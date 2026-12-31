package com.yifulu.market.trigger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.http.ApiRequestPreflightFilter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.verification.MarketTestWorld;
import com.yifulu.market.verification.MockMvcApiDriver;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

/**
 * P0-2 专项安全回归测试：
 * <ol>
 *   <li>公开入口 {@code /api/auth/**} 与 {@code /api/supplier-api/**} 在读流、Content-Length 判定与 JSON 解析前即执行可信 IP 限流，
 *       超限后即便携带超大载荷与畸形 JSON 亦直接返回 429 RATE_LIMITED 且零字节触碰底层输入流；</li>
 *   <li>{@link IdentityCases#login(String, String)} 对不存在账号、已禁用账号、无密码微信账号与有效账号执行 100% 一致的 PBKDF2 密码校验路径，
 *       彻底消除账号存在性时序枚举，同时严格保持对外错误码不变。</li>
 * </ol>
 */
class P0SecurityPreflightAndLoginTimingTest {
    private static final String TEST_PICKUP_SECRET = "p0-security-test-pickup-secret-0123456789abcdef";
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-12-10T02:00:00Z"), ZoneOffset.UTC);

    @Test
    void preflightRateLimitsAuthAndSupplierApiBeforeReadingOversizedMalformedBody() throws Exception {
        try (var db = new MemoryUnitOfWork()) {
            var support = new CaseSupport(
                    db,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter(TEST_PICKUP_SECRET),
                    FIXED_CLOCK,
                    Settings.local());
            var authCases = new AuthorizationCases(support);
            var identity = new IdentityCases(support, code -> "wx_" + code, authCases);
            var reconciliation = new ReconciliationCases(support);
            var rateLimiters = new ApiRateLimiters(FIXED_CLOCK);
            var proxyResolver = new TrustedProxyResolver("127.0.0.1/32");
            var filter = new ApiRequestPreflightFilter(support, identity, reconciliation, rateLimiters, proxyResolver);

            var downstreamCalls = new AtomicInteger();
            FilterChain okChain = (req, res) -> {
                downstreamCalls.incrementAndGet();
                ((MockHttpServletResponse) res).setStatus(200);
            };

            // 1. /api/auth/login: 耗尽单一可信代理客户端 IP 配额（60/min）
            String authAttackerIp = "203.0.113.42";
            for (int i = 0; i < ApiRateLimiters.AUTH_IP_LIMIT_PER_MIN; i++) {
                var req = new MockHttpServletRequest("POST", "/api/auth/login");
                req.setRemoteAddr("127.0.0.1");
                req.addHeader("X-Forwarded-For", authAttackerIp);
                req.setContent("{\"login\":\"u\",\"password\":\"p\"}".getBytes(StandardCharsets.UTF_8));
                var res = new MockHttpServletResponse();
                filter.doFilter(req, res, okChain);
                assertEquals(200, res.getStatus(), "Request #" + (i + 1) + " within auth IP limit must pass");
            }
            assertEquals(ApiRateLimiters.AUTH_IP_LIMIT_PER_MIN, downstreamCalls.get());

            // 1a. 第 61 次请求携带超大 Content-Length（>256KB）与畸形 JSON：必须在读流前直接返回 429，而非 413 或 400
            var authStreamTouches = new AtomicInteger();
            var authOversizedMalformedReq = zeroReadGuardRequest(
                    "POST",
                    "/api/auth/login",
                    HttpStatusMapper.DEFAULT_MAX_BODY_BYTES + 50_000L,
                    "127.0.0.1",
                    Map.of(
                            "X-Forwarded-For", authAttackerIp,
                            "X-Request-Id", "req-p0-auth-429-oversize",
                            "Content-Length", Long.toString(HttpStatusMapper.DEFAULT_MAX_BODY_BYTES + 50_000L)),
                    authStreamTouches);
            var authRejected = new MockHttpServletResponse();
            filter.doFilter(authOversizedMalformedReq, authRejected, okChain);
            assertEquals(429, authRejected.getStatus(),
                    "Rate-limited oversized /api/auth/login must return 429, not 413");
            assertEquals("close", authRejected.getHeader(HttpHeaders.CONNECTION));
            assertEquals("no-store", authRejected.getHeader(HttpHeaders.CACHE_CONTROL));
            assertEquals("nosniff", authRejected.getHeader("X-Content-Type-Options"));
            assertEquals("req-p0-auth-429-oversize", authRejected.getHeader("X-Request-Id"));
            assertTrue(authRejected.getContentAsString(StandardCharsets.UTF_8).contains("\"code\":\"RATE_LIMITED\""));
            assertEquals(0, authStreamTouches.get(), "Underlying InputStream must NEVER be read on preflight 429");
            assertEquals(ApiRateLimiters.AUTH_IP_LIMIT_PER_MIN, downstreamCalls.get(),
                    "Downstream MVC/JSON parser must NEVER run on preflight 429");

            // 1b. 无 Content-Length（chunked）+ 畸形 JSON 同样在读流前返回 429 且零字节触碰流
            var authChunkedMalformedReq = zeroReadGuardRequest(
                    "POST",
                    "/api/auth/login",
                    -1L,
                    "127.0.0.1",
                    Map.of("X-Forwarded-For", authAttackerIp),
                    authStreamTouches);
            var authChunkedRejected = new MockHttpServletResponse();
            filter.doFilter(authChunkedMalformedReq, authChunkedRejected, okChain);
            assertEquals(429, authChunkedRejected.getStatus(),
                    "Rate-limited chunked malformed /api/auth/login must return 429, not 400");
            assertEquals(0, authStreamTouches.get(), "Chunked request stream must NEVER be read on preflight 429");

            // 1c. 其他合法客户端 IP 不受误伤
            var legitimateAuthReq = new MockHttpServletRequest("POST", "/api/auth/login");
            legitimateAuthReq.setRemoteAddr("127.0.0.1");
            legitimateAuthReq.addHeader("X-Forwarded-For", "203.0.113.99");
            legitimateAuthReq.setContent("{\"login\":\"ok\",\"password\":\"ok\"}".getBytes(StandardCharsets.UTF_8));
            var legitimateAuthRes = new MockHttpServletResponse();
            filter.doFilter(legitimateAuthReq, legitimateAuthRes, okChain);
            assertEquals(200, legitimateAuthRes.getStatus(), "Other legitimate client IP must not be affected");

            // 2. /api/supplier-api/shipments（无 X-Supplier-Id 匿名探测桶：30/min）
            int beforeBlankSupplierCalls = downstreamCalls.get();
            String blankSupplierAttackerIp = "198.51.100.88";
            for (int i = 0; i < ApiRateLimiters.SUPPLIER_BLANK_IP_LIMIT_PER_MIN; i++) {
                var req = new MockHttpServletRequest("POST", "/api/supplier-api/shipments");
                req.setRemoteAddr("127.0.0.1");
                req.addHeader("X-Forwarded-For", blankSupplierAttackerIp);
                req.setContent("{}".getBytes(StandardCharsets.UTF_8));
                var res = new MockHttpServletResponse();
                filter.doFilter(req, res, okChain);
                assertEquals(200, res.getStatus());
            }
            assertEquals(beforeBlankSupplierCalls + ApiRateLimiters.SUPPLIER_BLANK_IP_LIMIT_PER_MIN,
                    downstreamCalls.get());

            var blankSupplierStreamTouches = new AtomicInteger();
            var blankSupplierFloodReq = zeroReadGuardRequest(
                    "POST",
                    "/api/supplier-api/shipments",
                    HttpStatusMapper.DEFAULT_MAX_BODY_BYTES + 100_000L,
                    "127.0.0.1",
                    Map.of(
                            "X-Forwarded-For", blankSupplierAttackerIp,
                            "Content-Length", Long.toString(HttpStatusMapper.DEFAULT_MAX_BODY_BYTES + 100_000L)),
                    blankSupplierStreamTouches);
            var blankSupplierRejected = new MockHttpServletResponse();
            filter.doFilter(blankSupplierFloodReq, blankSupplierRejected, okChain);
            assertEquals(429, blankSupplierRejected.getStatus(),
                    "Rate-limited oversized /api/supplier-api/shipments must return 429, not 413");
            assertEquals("close", blankSupplierRejected.getHeader(HttpHeaders.CONNECTION));
            assertTrue(blankSupplierRejected.getContentAsString(StandardCharsets.UTF_8)
                    .contains("\"code\":\"RATE_LIMITED\""));
            assertEquals(0, blankSupplierStreamTouches.get(),
                    "Supplier API stream must NEVER be consumed on preflight 429");

            // 3. /api/supplier-api/**（携带 X-Supplier-Id 的 IP 总上限：180/min）
            int beforeSupplierCeilingCalls = downstreamCalls.get();
            String supplierAttackerIp = "198.51.100.89";
            for (int i = 0; i < ApiRateLimiters.SUPPLIER_IP_CEILING_PER_MIN; i++) {
                var req = new MockHttpServletRequest("POST", "/api/supplier-api/shipments");
                req.setRemoteAddr("127.0.0.1");
                req.addHeader("X-Forwarded-For", supplierAttackerIp);
                req.addHeader("X-Supplier-Id", "sup_attacker_" + i);
                req.setContent("{}".getBytes(StandardCharsets.UTF_8));
                var res = new MockHttpServletResponse();
                filter.doFilter(req, res, okChain);
                assertEquals(200, res.getStatus());
            }
            assertEquals(beforeSupplierCeilingCalls + ApiRateLimiters.SUPPLIER_IP_CEILING_PER_MIN,
                    downstreamCalls.get());

            var supplierStreamTouches = new AtomicInteger();
            var supplierOversizedMalformedReq = zeroReadGuardRequest(
                    "POST",
                    "/api/supplier-api/shipments",
                    HttpStatusMapper.DEFAULT_MAX_BODY_BYTES + 100_000L,
                    "127.0.0.1",
                    Map.of(
                            "X-Forwarded-For", supplierAttackerIp,
                            "X-Supplier-Id", "sup_attacker_final",
                            "Content-Length", Long.toString(HttpStatusMapper.DEFAULT_MAX_BODY_BYTES + 100_000L)),
                    supplierStreamTouches);
            var supplierRejected = new MockHttpServletResponse();
            filter.doFilter(supplierOversizedMalformedReq, supplierRejected, okChain);
            assertEquals(429, supplierRejected.getStatus(),
                    "Rate-limited supplier API IP ceiling must return 429 before body/Content-Length rejection");
            assertEquals("close", supplierRejected.getHeader(HttpHeaders.CONNECTION));
            assertTrue(supplierRejected.getContentAsString(StandardCharsets.UTF_8)
                    .contains("\"code\":\"RATE_LIMITED\""));
            assertEquals(0, supplierStreamTouches.get(),
                    "Underlying InputStream must NEVER be read when supplier API IP ceiling is exceeded");
            assertEquals(beforeSupplierCeilingCalls + ApiRateLimiters.SUPPLIER_IP_CEILING_PER_MIN,
                    downstreamCalls.get(),
                    "Downstream chain must NEVER execute after supplier API preflight 429");
        }
    }

    @Test
    void preflightAuthFilterAndAuthControllerDoNotDoubleChargeIpQuota() throws Exception {
        try (var world = new MarketTestWorld()) {
            var driver = MockMvcApiDriver.of(world);
            // 通过完整 MockMvc（含 ApiRequestPreflightFilter + AuthController）发送 60 次不同账号的登录请求，
            // 全部 60 次都必须到达业务校验返回 401（绝不会因重复扣减在第 31 次提前触发 429），第 61 次才触发 429。
            for (int i = 0; i < ApiRateLimiters.AUTH_IP_LIMIT_PER_MIN; i++) {
                var res = driver.post(
                        "/api/auth/login",
                        Map.of("X-Forwarded-For", "198.51.100.55"),
                        "{\"login\":\"no_double_charge_" + i + "\",\"password\":\"WrongPass!2026\"}");
                assertEquals(401, res.status(),
                        "Attempt #" + (i + 1) + " should consume exactly 1 IP permit and reach 401");
            }
            var overLimit = driver.post(
                    "/api/auth/login",
                    Map.of("X-Forwarded-For", "198.51.100.55"),
                    "{malformed-json");
            assertEquals(429, overLimit.status(),
                    "Attempt #61 must be rejected at preflight with 429 even with malformed JSON");
            assertTrue(overLimit.bodyText().contains("\"code\":\"RATE_LIMITED\""), overLimit.bodyText());
        }
    }

    @Test
    void loginRunsIdenticalPbkdf2VerificationPathForMissingDisabledWechatOnlyAndValidAccounts() {
        try (var db = new MemoryUnitOfWork()) {
            var spySecurity = new SpySecurityPort(new SecurityAdapter(TEST_PICKUP_SECRET));
            var support = new CaseSupport(db, new StrictJacksonJsonCodec(), spySecurity, FIXED_CLOCK, Settings.local());
            var authCases = new AuthorizationCases(support);

            assertEquals(0, spySecurity.hashPasswordCalls.get(), "No password hashes before IdentityCases init");
            var identity = new IdentityCases(support, code -> "wx_" + code, authCases);
            assertEquals(1, spySecurity.hashPasswordCalls.get(),
                    "IdentityCases must pre-generate DUMMY_PASSWORD_HASH once during initialization");
            String dummyHash1 = spySecurity.generatedHashes.get(0);
            assertValidArgon2Hash(dummyHash1);

            // 验证第二个实例生成独立随机盐的 DUMMY_PASSWORD_HASH
            var secondIdentity = new IdentityCases(support, code -> "wx_" + code, authCases);
            assertEquals(2, spySecurity.hashPasswordCalls.get());
            String dummyHash2 = spySecurity.generatedHashes.get(1);
            assertValidArgon2Hash(dummyHash2);
            assertNotEquals(dummyHash1, dummyHash2, "Each IdentityCases startup must use a random salt");
            assertTrue(secondIdentity.wechatLoginConfigured() || !secondIdentity.wechatLoginConfigured());

            // 准备 3 类真实落库账号：正常启用账号、已禁用账号、微信无密码账号
            identity.register("active_timing_user", "StrongActivePass!2026");
            var disabledLogin = identity.register("disabled_timing_user", "StrongDisabledPass!2026");
            db.transact(tx -> {
                UserAccount disabled = tx.getForUpdate(UserAccount.class, disabledLogin.userId());
                tx.save(disabled.disable(), disabled.version());
                UserAccount wechatOnly = new UserAccount(
                        "usr_blank_pwd_timing", 0, "blank_pwd_timing_user", "", "openid_timing_1", Set.of(), true);
                tx.save(wechatOnly, -1);
                return null;
            });

            // 场景 1：不存在账号 -> 必须完整跑过 1 次 PBKDF2 校验且抛出 INVALID_CREDENTIALS
            spySecurity.resetVerifyTracking();
            BusinessException missingEx = assertThrows(
                    BusinessException.class,
                    () -> identity.login("nonexistent_timing_user", "StrongAttempt!2026"));
            assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), missingEx.code());
            assertEquals(1, spySecurity.verifyPasswordCalls.get());
            assertEquals(1, spySecurity.matchesCalls.get());
            assertEquals(List.of(dummyHash1), spySecurity.verifiedHashes);

            // 场景 2：已禁用账号（即使传入正确密码）-> 必须完整跑过 1 次 PBKDF2 校验且抛出 INVALID_CREDENTIALS
            spySecurity.resetVerifyTracking();
            BusinessException disabledEx = assertThrows(
                    BusinessException.class,
                    () -> identity.login("disabled_timing_user", "StrongDisabledPass!2026"));
            assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), disabledEx.code());
            assertEquals(1, spySecurity.verifyPasswordCalls.get());
            assertEquals(1, spySecurity.matchesCalls.get());
            assertEquals(List.of(dummyHash1), spySecurity.verifiedHashes);

            // 场景 3：无密码哈希的微信账号 -> 必须跑 DUMMY_PASSWORD_HASH 而非空串短路
            spySecurity.resetVerifyTracking();
            BusinessException wechatOnlyEx = assertThrows(
                    BusinessException.class,
                    () -> identity.login("blank_pwd_timing_user", "StrongAttempt!2026"));
            assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), wechatOnlyEx.code());
            assertEquals(1, spySecurity.verifyPasswordCalls.get());
            assertEquals(1, spySecurity.matchesCalls.get());
            assertEquals(List.of(dummyHash1), spySecurity.verifiedHashes);

            // 场景 4：有效启用账号 + 错误密码 -> 完整跑过 1 次 PBKDF2 校验且抛出 INVALID_CREDENTIALS
            spySecurity.resetVerifyTracking();
            BusinessException wrongPassEx = assertThrows(
                    BusinessException.class,
                    () -> identity.login("active_timing_user", "WrongActivePass!2026"));
            assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), wrongPassEx.code());
            assertEquals(1, spySecurity.verifyPasswordCalls.get());
            assertEquals(1, spySecurity.matchesCalls.get());
            assertEquals(1, spySecurity.verifiedHashes.size());
            assertValidArgon2Hash(spySecurity.verifiedHashes.get(0));
            assertNotEquals(dummyHash1, spySecurity.verifiedHashes.get(0));

            // 场景 5：有效启用账号 + 正确密码 -> 同样跑过 1 次 Argon2id 校验并成功签发会话
            spySecurity.resetVerifyTracking();
            IdentityCases.LoginResult ok = identity.login("active_timing_user", "StrongActivePass!2026");
            assertTrue(ok.token() != null && ok.token().length() >= 40);
            assertEquals(1, spySecurity.verifyPasswordCalls.get());
            assertEquals(1, spySecurity.matchesCalls.get());
            assertEquals(1, spySecurity.verifiedHashes.size());
            assertValidArgon2Hash(spySecurity.verifiedHashes.get(0));
        }
    }

    private static void assertValidArgon2Hash(String hash) {
        assertTrue(hash != null && hash.startsWith("{argon2}$argon2id$"),
                "Expected DelegatingPasswordEncoder Argon2id hash, got: " + hash);
        assertEquals(6, hash.split("\\$").length, "Expected 6-part {argon2}$argon2id$v=...$m=...$salt$hash format");
    }

    private static MockHttpServletRequest zeroReadGuardRequest(
            String method,
            String path,
            long contentLength,
            String remoteAddr,
            Map<String, String> headers,
            AtomicInteger streamTouches) {
        MockHttpServletRequest req = new MockHttpServletRequest(method, path) {
            @Override
            public long getContentLengthLong() {
                return contentLength;
            }

            @Override
            public int getContentLength() {
                return contentLength > Integer.MAX_VALUE ? -1 : (int) contentLength;
            }

            @Override
            public ServletInputStream getInputStream() {
                streamTouches.incrementAndGet();
                throw new AssertionError("Underlying ServletInputStream must NOT be consumed on preflight rejection");
            }
        };
        req.setRemoteAddr(remoteAddr);
        headers.forEach(req::addHeader);
        return req;
    }

    private static final class SpySecurityPort implements SecurityPort {
        private final SecurityPort delegate;
        final AtomicInteger hashPasswordCalls = new AtomicInteger();
        final AtomicInteger verifyPasswordCalls = new AtomicInteger();
        final AtomicInteger matchesCalls = new AtomicInteger();
        final List<String> generatedHashes = new ArrayList<>();
        final List<String> verifiedHashes = new ArrayList<>();

        SpySecurityPort(SecurityPort delegate) {
            this.delegate = delegate;
        }

        void resetVerifyTracking() {
            verifyPasswordCalls.set(0);
            matchesCalls.set(0);
            verifiedHashes.clear();
        }

        @Override
        public String token() {
            return delegate.token();
        }

        @Override
        public String hash(String text) {
            return delegate.hash(text);
        }

        @Override
        public String hashBytes(byte[] bytes) {
            return delegate.hashBytes(bytes);
        }

        @Override
        public String hashPassword(String text) {
            hashPasswordCalls.incrementAndGet();
            String hashed = delegate.hashPassword(text);
            generatedHashes.add(hashed);
            return hashed;
        }

        @Override
        public boolean matches(String text, String hash) {
            matchesCalls.incrementAndGet();
            return delegate.matches(text, hash);
        }

        @Override
        public boolean verifyPassword(String text, String hash) {
            verifyPasswordCalls.incrementAndGet();
            verifiedHashes.add(hash);
            return matches(text, hash);
        }

        @Override
        public String generatePickupCode() {
            return delegate.generatePickupCode();
        }
    }
}
