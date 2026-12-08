package com.yifulu.market.app.cloud;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.shared.adapter.port.DistributedRateLimiterPort.RateLimitDecision;
import com.yifulu.market.infrastructure.cloud.FixedWindowRedisRateLimiter;
import com.yifulu.market.infrastructure.cloud.FixedWindowRedisRateLimiter.FailureMode;
import com.yifulu.market.infrastructure.cloud.InMemorySlidingWindowRateLimiter;
import com.yifulu.market.infrastructure.cloud.MinimalRespClient;
import com.yifulu.market.infrastructure.cloud.MinimalRespClient.EndpointConfig;
import com.yifulu.market.infrastructure.cloud.MinimalRespClient.RespException;
import com.yifulu.market.infrastructure.cloud.ProdConfigFailFastGuard;
import com.yifulu.market.infrastructure.cloud.ProdConfigFailFastGuard.ProdConfigViolationException;
import com.yifulu.market.infrastructure.cloud.ProdConfigFailFastGuard.ValidationReport;
import com.yifulu.market.infrastructure.cloud.ProdConfigFailFastGuard.ViolationCode;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;

/**
 * 分布式限流（16 线程并发精确放行 + 本地 TCP RESP2 协议端到端）与生产配置启动 Fail-Fast 守卫全量测试。
 */
class RateLimiterAndProdGuardTest {

    @Test
    void inMemorySlidingWindowEnforcesExactConcurrencyLimitWith16ThreadsAndCleansExpiredBuckets() throws Exception {
        InMemorySlidingWindowRateLimiter limiter = new InMemorySlidingWindowRateLimiter(4);
        assertTrue(limiter.healthy());

        int threads = 16;
        int maxPermits = 10;
        Duration window = Duration.ofSeconds(10);
        Instant t0 = Instant.parse("2026-12-07T10:00:00Z");

        CyclicBarrier barrier = new CyclicBarrier(threads);
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        try {
            List<Callable<RateLimitDecision>> tasks = new ArrayList<>(threads);
            for (int i = 0; i < threads; i++) {
                tasks.add(() -> {
                    barrier.await();
                    return limiter.tryAcquire("login:138****5678", maxPermits, window, t0);
                });
            }
            List<Future<RateLimitDecision>> futures = pool.invokeAll(tasks);
            int allowedCount = 0;
            int rejectedCount = 0;
            for (Future<RateLimitDecision> future : futures) {
                RateLimitDecision decision = future.get();
                if (decision.allowed()) {
                    allowedCount++;
                    assertEquals(0L, decision.retryAfterMillis());
                } else {
                    rejectedCount++;
                    assertEquals(0, decision.remaining());
                    assertTrue(decision.retryAfterMillis() > 0L);
                }
            }
            assertEquals(10, allowedCount);
            assertEquals(6, rejectedCount);
        } finally {
            pool.shutdownNow();
        }

        // 窗口滑过 10 秒后恢复放行，且周期清理可回收已过期桶避免内存泄漏
        Instant tAfterWindow = t0.plusSeconds(11);
        assertTrue(limiter.tryAcquire("login:138****5678", maxPermits, window, tAfterWindow).allowed());
        int purged = limiter.purgeExpired(tAfterWindow.plusSeconds(11));
        assertEquals(1, purged);
        assertEquals(0, limiter.trackedBucketCount());

        // 乱序时间戳场景：较早过期时间戳落入较新时间戳之后时，仍必须按最小时间戳正确淘汰不误拒
        Instant t20 = Instant.parse("2026-12-07T10:00:20Z");
        Instant t10 = Instant.parse("2026-12-07T10:00:10Z");
        Instant t25 = Instant.parse("2026-12-07T10:00:25Z");
        assertTrue(limiter.tryAcquire("out-of-order:k1", 2, Duration.ofSeconds(10), t20).allowed());
        assertTrue(limiter.tryAcquire("out-of-order:k1", 2, Duration.ofSeconds(10), t10).allowed());
        assertTrue(limiter.tryAcquire("out-of-order:k1", 2, Duration.ofSeconds(10), t25).allowed());
    }

    @Test
    void redisRespRateLimiterExecutesAuthSelectEvalFallbackAndDistinguishesFailClosedVsFailOpen() throws Exception {
        String redisPassword = "r3d1s-p5-test-password-only";
        Instant now = Instant.parse("2026-12-07T11:00:00Z");
        Duration window = Duration.ofSeconds(30);
        int port;

        try (LocalRespSimulatorServer redis = new LocalRespSimulatorServer(redisPassword)) {
            port = redis.port();
            FixedWindowRedisRateLimiter.Config closedCfg = FixedWindowRedisRateLimiter.Config.builder()
                    .host("127.0.0.1")
                    .port(port)
                    .password(redisPassword)
                    .database(2)
                    .failureMode(FailureMode.FAIL_CLOSED)
                    .build();
            assertFalse(closedCfg.toString().contains(redisPassword));

            FixedWindowRedisRateLimiter limiter = new FixedWindowRedisRateLimiter(closedCfg);
            assertTrue(limiter.healthy());

            RateLimitDecision d1 = limiter.tryAcquire("sms:138****5678", 3, window, now);
            RateLimitDecision d2 = limiter.tryAcquire("sms:138****5678", 3, window, now);
            RateLimitDecision d3 = limiter.tryAcquire("sms:138****5678", 3, window, now);
            RateLimitDecision d4 = limiter.tryAcquire("sms:138****5678", 3, window, now);

            assertTrue(d1.allowed());
            assertEquals(2, d1.remaining());
            assertTrue(d2.allowed());
            assertEquals(1, d2.remaining());
            assertTrue(d3.allowed());
            assertEquals(0, d3.remaining());
            assertFalse(d4.allowed());
            assertEquals(0, d4.remaining());
            assertTrue(d4.retryAfterMillis() > 0L);

            assertTrue(redis.receivedCommands().contains("AUTH"));
            assertTrue(redis.receivedCommands().contains("SELECT"));
            assertTrue(redis.receivedCommands().contains("EVAL"));

            // 验证服务端不支持 EVAL 时自动回退到 INCR + PEXPIRE
            redis.setRejectEvalAsUnknown(true);
            RateLimitDecision fb1 = limiter.tryAcquire("pay:order-001", 2, window, now);
            RateLimitDecision fb2 = limiter.tryAcquire("pay:order-001", 2, window, now);
            RateLimitDecision fb3 = limiter.tryAcquire("pay:order-001", 2, window, now);
            assertTrue(fb1.allowed());
            assertTrue(fb2.allowed());
            assertFalse(fb3.allowed());
            assertTrue(redis.receivedCommands().contains("INCR"));
            assertTrue(redis.receivedCommands().contains("PEXPIRE"));

            // 密码错误时：FAIL_CLOSED 拒绝，FAIL_OPEN 放行
            FixedWindowRedisRateLimiter wrongPwdClosed = new FixedWindowRedisRateLimiter(
                    FixedWindowRedisRateLimiter.Config.builder()
                            .host("127.0.0.1")
                            .port(port)
                            .password("wrong-pwd")
                            .failureMode(FailureMode.FAIL_CLOSED)
                            .build());
            assertFalse(wrongPwdClosed.healthy());
            assertFalse(wrongPwdClosed.tryAcquire("login:u1", 5, window, now).allowed());

            FixedWindowRedisRateLimiter wrongPwdOpen = new FixedWindowRedisRateLimiter(
                    FixedWindowRedisRateLimiter.Config.builder()
                            .host("127.0.0.1")
                            .port(port)
                            .password("wrong-pwd")
                            .failureMode(FailureMode.FAIL_OPEN)
                            .build());
            assertTrue(wrongPwdOpen.tryAcquire("browse:catalog", 5, window, now).allowed());
        }

        // 服务端已断开：验证断连场景下 FAIL_CLOSED 与 FAIL_OPEN 行为分化
        FixedWindowRedisRateLimiter closedDisconnected = new FixedWindowRedisRateLimiter(
                FixedWindowRedisRateLimiter.Config.builder()
                        .host("127.0.0.1")
                        .port(port)
                        .password(redisPassword)
                        .failureMode(FailureMode.FAIL_CLOSED)
                        .build());
        assertFalse(closedDisconnected.healthy());
        assertFalse(closedDisconnected.tryAcquire("login:u2", 5, window, now).allowed());

        FixedWindowRedisRateLimiter openDisconnected = new FixedWindowRedisRateLimiter(
                FixedWindowRedisRateLimiter.Config.builder()
                        .host("127.0.0.1")
                        .port(port)
                        .password(redisPassword)
                        .failureMode(FailureMode.FAIL_OPEN)
                        .build());
        assertFalse(openDisconnected.healthy());
        assertTrue(openDisconnected.tryAcquire("browse:home", 5, window, now).allowed());
    }

    @Test
    void prodConfigFailFastGuardPassesCompliantProdConfigAndSkipsNonProd() {
        Map<String, String> validProd = validProdEnv();
        ValidationReport prodReport = ProdConfigFailFastGuard.verifyOrThrow(validProd);
        assertTrue(prodReport.prodActive());
        assertTrue(prodReport.passed());
        assertTrue(prodReport.violations().isEmpty());

        Map<String, String> devEnv = Map.of(
                "APP_PROFILE", "dev",
                "DEV_MODE", "true",
                "DB_PASSWORD", "1234");
        ValidationReport devReport = ProdConfigFailFastGuard.verifyOrThrow(devEnv);
        assertFalse(devReport.prodActive());
        assertTrue(devReport.passed());
    }

    @Test
    void prodConfigFailFastGuardBlocksAllEightInsecureCategoriesWithoutLeakingSecrets() {
        // 1. 测试/开发模式或内存/H2/测试支付通道
        assertBlockedWithCode(
                withOverride(validProdEnv(),
                        Map.of("ALLOW_TEST_PAY", "true", "DEV_MODE", "true", "PAYMENT_CHANNEL", "TEST")),
                ViolationCode.TEST_OR_DEV_MODE_ENABLED,
                "ALLOW_TEST_PAY");
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("STORAGE_MODE", "memory")),
                ViolationCode.TEST_OR_DEV_MODE_ENABLED,
                "STORAGE_MODE");
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("DB_JDBC_URL", "jdbc:h2:mem:yifulu")),
                ViolationCode.TEST_OR_DEV_MODE_ENABLED,
                "DB_JDBC_URL");

        // 2. MySQL JDBC URL 缺失 serverTimezone=UTC
        String noUtcUrl = "jdbc:mysql://rm-bp1xxxx.mysql.rds.aliyuncs.com:3306/yifulu?useSSL=true";
        ProdConfigViolationException urlEx = assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("DB_JDBC_URL", noUtcUrl)),
                ViolationCode.DB_URL_MISSING_UTC_TIMEZONE,
                "DB_JDBC_URL");
        assertFalse(urlEx.getMessage().contains(noUtcUrl));

        // 3. MySQL 弱口令或短密码
        String weakSecret = "changeme_super_weak_value";
        ProdConfigViolationException pwdEx = assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("DB_PASSWORD", weakSecret)),
                ViolationCode.DB_PASSWORD_WEAK_OR_MISSING,
                "DB_PASSWORD");
        assertFalse(pwdEx.getMessage().contains(weakSecret));

        ProdConfigViolationException shortPwdEx = assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("DB_PASSWORD", "A9#xK2!mQ7")),
                ViolationCode.DB_PASSWORD_WEAK_OR_MISSING,
                "DB_PASSWORD");
        assertFalse(shortPwdEx.getMessage().contains("A9#xK2!mQ7"));

        // 4. 字段级加密主密钥 / 盲索引胡椒过短或含占位字样
        String shortKey = Base64.getEncoder().encodeToString(new byte[]{1, 2, 3, 4, 5, 6, 7, 8});
        String placeholderPepper = "default-pepper-placeholder-value-must-not-appear";
        ProdConfigViolationException keyEx = assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of(
                        "PII_MASTER_KEY", shortKey,
                        "BLIND_INDEX_PEPPER", placeholderPepper)),
                ViolationCode.PII_KEY_WEAK_OR_SHORT,
                "PII_MASTER_KEY");
        assertFalse(keyEx.getMessage().contains(shortKey));
        assertFalse(keyEx.getMessage().contains(placeholderPepper));

        // 5. OSS 两桶同名 / 预签名 > 60s / 未启用 HTTPS
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of(
                        "OSS_PUBLIC_BUCKET", "yifulu-shared-bucket",
                        "OSS_PRIVATE_BUCKET", "yifulu-shared-bucket",
                        "OSS_PRESIGN_MAX_TTL_SECONDS", "120",
                        "OSS_ENDPOINT", "http://oss-cn-hangzhou.aliyuncs.com")),
                ViolationCode.OSS_SECURITY_CONFIG_INVALID,
                "OSS_ENDPOINT");

        // 6. CORS 通配符 *
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("CORS_ALLOWED_ORIGINS", "https://market.example.com,*")),
                ViolationCode.CORS_WILDCARD_FORBIDDEN,
                "CORS_ALLOWED_ORIGINS");

        // 7. 会话 Cookie 未开启 Secure + HttpOnly
        assertBlockedWithCode(
                withOverride(validProdEnv(),
                        Map.of("SESSION_COOKIE_SECURE", "false", "SESSION_COOKIE_HTTP_ONLY", "false")),
                ViolationCode.SESSION_COOKIE_INSECURE,
                "SESSION_COOKIE_SECURE");

        // 8. 缺失阿里云 ICP 备案号
        Map<String, String> missingIcp = validProdEnv();
        missingIcp.remove("YIFULU_ICP_FILING_NO");
        assertBlockedWithCode(missingIcp, ViolationCode.ICP_FILING_NO_MISSING, "YIFULU_ICP_FILING_NO");
    }

    @Test
    void prodConfigFailFastGuardBlocksAliasShadowingDuplicateTimezoneAndCrossEncodedSameKeys() {
        // 1. APP_PROFILE=dev 不能遮蔽 SPRING_PROFILES_ACTIVE=prod
        Map<String, String> springProdShadowed = withOverride(
                validProdEnv(),
                Map.of(
                        "APP_PROFILE", "dev",
                        "SPRING_PROFILES_ACTIVE", "prod",
                        "DB_PASSWORD", "1234"));
        assertTrue(ProdConfigFailFastGuard.isProdProfile(springProdShadowed));
        assertBlockedWithCode(springProdShadowed, ViolationCode.DB_PASSWORD_WEAK_OR_MISSING, "DB_PASSWORD");

        // 2. 主键为安全值时，别名危险开关/通道/存储模式/CORS 仍必须被拦截
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("ALLOW_TEST_PAY", "false", "YIFULU_ALLOW_TEST_PAY", "true")),
                ViolationCode.TEST_OR_DEV_MODE_ENABLED,
                "YIFULU_ALLOW_TEST_PAY");
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("DEV_MODE", "false", "YIFULU_DEV_MODE", "true")),
                ViolationCode.TEST_OR_DEV_MODE_ENABLED,
                "YIFULU_DEV_MODE");
        assertBlockedWithCode(
                withOverride(validProdEnv(),
                        Map.of("PAYMENT_CHANNEL", "WECHAT_PAY_V3", "YIFULU_PAYMENT_CHANNEL", "mock")),
                ViolationCode.TEST_OR_DEV_MODE_ENABLED,
                "YIFULU_PAYMENT_CHANNEL");
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("STORAGE_MODE", "mysql", "YIFULU_STORAGE_MODE", "h2")),
                ViolationCode.TEST_OR_DEV_MODE_ENABLED,
                "YIFULU_STORAGE_MODE");
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("YIFULU_CORS_ALLOWED_ORIGINS", "*")),
                ViolationCode.CORS_WILDCARD_FORBIDDEN,
                "YIFULU_CORS_ALLOWED_ORIGINS");

        // 3. DB_JDBC_URL / DB_PASSWORD 合规时，Spring 别名违规仍必须被拦截
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("SPRING_DATASOURCE_URL", "jdbc:h2:mem:evil")),
                ViolationCode.TEST_OR_DEV_MODE_ENABLED,
                "SPRING_DATASOURCE_URL");
        assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("SPRING_DATASOURCE_PASSWORD", "1234")),
                ViolationCode.DB_PASSWORD_WEAK_OR_MISSING,
                "SPRING_DATASOURCE_PASSWORD");

        // 4. JDBC 重复 serverTimezone 参数覆盖或片段伪造必须拦截
        assertBlockedWithCode(
                withOverride(
                        validProdEnv(),
                        Map.of(
                                "DB_JDBC_URL",
                                "jdbc:mysql://rm-bp1prod.mysql.rds.aliyuncs.com:3306/yifulu?serverTimezone=UTC&serverTimezone=Asia/Shanghai")),
                ViolationCode.DB_URL_MISSING_UTC_TIMEZONE,
                "DB_JDBC_URL");
        assertBlockedWithCode(
                withOverride(
                        validProdEnv(),
                        Map.of(
                                "DB_JDBC_URL",
                                "jdbc:mysql://rm-bp1prod.mysql.rds.aliyuncs.com:3306/yifulu?useSSL=true#&serverTimezone=UTC")),
                ViolationCode.DB_URL_MISSING_UTC_TIMEZONE,
                "DB_JDBC_URL");

        // 5. 主密钥与盲索引胡椒跨 Base64 / Hex 编码对应相同 32 字节时必须拦截
        byte[] sameKey = new byte[32];
        for (int i = 0; i < sameKey.length; i++) {
            sameKey[i] = (byte) (i * 13 + 5);
        }
        String base64Same = Base64.getEncoder().encodeToString(sameKey);
        String hexSame = toHex(sameKey);
        ProdConfigViolationException sameKeyEx = assertBlockedWithCode(
                withOverride(validProdEnv(), Map.of("PII_MASTER_KEY", base64Same, "BLIND_INDEX_PEPPER", hexSame)),
                ViolationCode.PII_KEY_WEAK_OR_SHORT,
                "BLIND_INDEX_PEPPER");
        assertFalse(sameKeyEx.getMessage().contains(base64Same));
        assertFalse(sameKeyEx.getMessage().contains(hexSame));
    }

    @Test
    void minimalRespClientRedactsPasswordInServerErrorAndEnforcesLineLengthLimit() throws Exception {
        String secretPwd = "redis-secret-do-not-echo-9988";
        try (ServerSocket echoErrServer = new ServerSocket(0)) {
            Thread serverThread = new Thread(() -> serveRawResp(echoErrServer, "-ERR bad auth " + secretPwd + "\r\n"));
            serverThread.start();
            MinimalRespClient client = new MinimalRespClient(new EndpointConfig(
                    "127.0.0.1",
                    echoErrServer.getLocalPort(),
                    secretPwd,
                    0,
                    Duration.ofSeconds(2),
                    Duration.ofSeconds(2)));
            RespException ex = assertThrows(RespException.class, () -> client.execute("PING"));
            assertTrue(ex.isServerError());
            assertFalse(ex.getMessage().contains(secretPwd));
            serverThread.join(2000L);
        }

        try (ServerSocket overlongServer = new ServerSocket(0)) {
            String overlong = "+" + "A".repeat(70_000) + "\r\n";
            Thread serverThread = new Thread(() -> serveRawResp(overlongServer, overlong));
            serverThread.start();
            MinimalRespClient client = new MinimalRespClient(new EndpointConfig(
                    "127.0.0.1",
                    overlongServer.getLocalPort(),
                    null,
                    0,
                    Duration.ofSeconds(2),
                    Duration.ofSeconds(2)));
            RespException ex = assertThrows(RespException.class, () -> client.execute("PING"));
            assertTrue(ex.getMessage().contains("安全上限"));
            serverThread.join(2000L);
        }
    }

    private static void serveRawResp(ServerSocket server, String rawReply) {
        try (Socket socket = server.accept()) {
            OutputStream out = socket.getOutputStream();
            out.write(rawReply.getBytes(StandardCharsets.UTF_8));
            out.flush();
        } catch (Exception ignored) {
            // 测试一次性应答服务端退出时忽略断开异常
        }
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b & 0xFF));
        }
        return sb.toString();
    }

    private static ProdConfigViolationException assertBlockedWithCode(
            Map<String, String> env,
            ViolationCode expectedCode,
            String expectedKey) {
        ProdConfigViolationException ex = assertThrows(ProdConfigViolationException.class,
                () -> ProdConfigFailFastGuard.verifyOrThrow(env));
        assertTrue(
                ex.violations().stream().anyMatch(v -> v.code() == expectedCode),
                "应命中违规码 " + expectedCode + "，实际为: " + ex.violations());
        assertTrue(ex.getMessage().contains(expectedKey), "异常消息应包含违规键名 " + expectedKey);
        return ex;
    }

    private static Map<String, String> validProdEnv() {
        byte[] keyA = new byte[32];
        byte[] keyB = new byte[32];
        for (int i = 0; i < 32; i++) {
            keyA[i] = (byte) (i * 7 + 13);
            keyB[i] = (byte) (i * 11 + 29);
        }
        Map<String, String> env = new LinkedHashMap<>();
        env.put("APP_PROFILE", "prod");
        env.put("DEV_MODE", "false");
        env.put("ALLOW_TEST_PAY", "false");
        env.put("PAYMENT_CHANNEL", "WECHAT_PAY_V3");
        env.put("STORAGE_MODE", "mysql");
        env.put("DB_JDBC_URL",
                "jdbc:mysql://rm-bp1prod.mysql.rds.aliyuncs.com:3306/yifulu?serverTimezone=UTC&useSSL=true");
        env.put("DB_PASSWORD", "K9#mP4!vQ8@zL2$wX6^nR3");
        env.put("PII_MASTER_KEY", Base64.getEncoder().encodeToString(keyA));
        env.put("BLIND_INDEX_PEPPER", Base64.getEncoder().encodeToString(keyB));
        env.put("OSS_ENDPOINT", "https://oss-cn-hangzhou.aliyuncs.com");
        env.put("OSS_PUBLIC_CDN_BASE_URL", "https://cdn.example.com");
        env.put("OSS_PUBLIC_BUCKET", "yifulu-prod-public-media");
        env.put("OSS_PRIVATE_BUCKET", "yifulu-prod-private-vault");
        env.put("OSS_PRESIGN_MAX_TTL_SECONDS", "60");
        env.put("CORS_ALLOWED_ORIGINS", "https://market.example.com,https://console.example.com");
        env.put("SESSION_COOKIE_SECURE", "true");
        env.put("SESSION_COOKIE_HTTP_ONLY", "true");
        env.put("YIFULU_ICP_FILING_NO", "浙ICP备2026008899号-1");
        return env;
    }

    private static Map<String, String> withOverride(Map<String, String> base, Map<String, String> overrides) {
        Map<String, String> copy = new LinkedHashMap<>(base);
        copy.putAll(overrides);
        return copy;
    }
}
