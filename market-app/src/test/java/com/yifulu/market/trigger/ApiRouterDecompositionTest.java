package com.yifulu.market.trigger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.logging.StructuredJsonLogger;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.BusinessException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class ApiRouterDecompositionTest {
    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advanceMillis(long millis) {
            this.current = this.current.plusMillis(millis);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }

    @Test
    void httpStatusMapperCoversEveryStatusBucketAndEdgeNullCodes() {
        // Transport-level mappings (400, 413, 500)
        assertEquals(400, HttpStatusMapper.httpStatus("INVALID_REQUEST"));
        assertEquals(413, HttpStatusMapper.httpStatus("REQUEST_TOO_LARGE"));
        assertEquals(500, HttpStatusMapper.httpStatus("INTERNAL_ERROR"));
        assertEquals(400, ApiRouter.httpStatus("INVALID_REQUEST"));
        assertEquals(413, ApiRouter.httpStatus("REQUEST_TOO_LARGE"));
        assertEquals(500, ApiRouter.httpStatus("INTERNAL_ERROR"));

        // 401 Unauthorized / Invalid credentials
        for (String code : List.of("UNAUTHORIZED", "INVALID_CREDENTIALS")) {
            assertEquals(401, HttpStatusMapper.businessStatus(code), code);
            assertEquals(401, ApiRouter.businessStatus(code), code);
            assertEquals(401, ApiRouter.httpStatus(code), code);
        }

        // 403 Forbidden / disabled / governance blocks (explicit ErrorCode registration)
        for (String code : List.of("FORBIDDEN", "PRIVILEGE_ESCALATION_FORBIDDEN", "MAKER_CHECKER_REQUIRED",
                "ACCOUNT_DISABLED", "SUPPLIER_DISABLED", "PC_STOREFRONT_DISABLED")) {
            assertEquals(403, HttpStatusMapper.businessStatus(code), code);
            assertEquals(403, ApiRouter.httpStatus(code), code);
        }

        // 404 Not found
        assertEquals(404, HttpStatusMapper.businessStatus("NOT_FOUND"));
        assertEquals(404, ApiRouter.httpStatus("NOT_FOUND"));

        // 409 Conflict / repreview / stock / idempotency / deletion obligations
        for (String code : List.of("VERSION_CONFLICT", "DATABASE_RETRYABLE_CONFLICT", "CHECKOUT_CHANGED_REPREVIEW",
                "OUT_OF_STOCK", "IDEMPOTENCY_CONFLICT", "ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
                "LAST_ADMIN_CANNOT_BE_REMOVED", "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE")) {
            assertEquals(409, HttpStatusMapper.businessStatus(code), code);
            assertEquals(409, ApiRouter.httpStatus(code), code);
        }

        // 429 Rate limited
        assertEquals(429, HttpStatusMapper.businessStatus("RATE_LIMITED"));
        assertEquals(429, ApiRouter.httpStatus("RATE_LIMITED"));

        // 503 Channel / external integration not configured
        for (String code : List.of("WECHAT_PAY_NOT_CONFIGURED", "WAYBILL_NOT_CONFIGURED",
                "LOGISTICS_TRACKING_NOT_CONFIGURED", "PAYMENT_CHANNEL_NOT_ENABLED")) {
            assertEquals(503, HttpStatusMapper.businessStatus(code), code);
            assertEquals(503, ApiRouter.httpStatus(code), code);
        }

        // 422 Unprocessable business codes, unregistered substring lookalikes, and edge/null inputs
        for (String code : new String[]{"INVALID_QUANTITY", "UNMAPPED_DOMAIN_CODE",
                "UNREGISTERED_FORBIDDEN_LOOKALIKE", "UNREGISTERED_CONFLICT_LOOKALIKE",
                "UNREGISTERED_NOT_CONFIGURED", "", "   ", null}) {
            assertEquals(422, HttpStatusMapper.businessStatus(code), "businessStatus for " + code);
            assertEquals(422, HttpStatusMapper.httpStatus(code), "httpStatus for " + code);
            assertEquals(422, ApiRouter.httpStatus(code), "ApiRouter.httpStatus for " + code);
        }

        // Route classification and payload size limits
        assertEquals(ApiRouter.UPLOAD_MAX_BODY_BYTES,
                HttpStatusMapper.maxBodyBytes("POST", "/api/commands/evidence.upload"));
        assertEquals(ApiRouter.RECONCILE_MAX_BODY_BYTES,
                HttpStatusMapper.maxBodyBytes("POST", "/api/commands/finance.reconcile"));
        assertEquals(ApiRouter.DEFAULT_MAX_BODY_BYTES, HttpStatusMapper.maxBodyBytes("POST", "/api/auth/login"));
        assertTrue(HttpStatusMapper.isCommandWriteRoute("POST", "/api/commands/order.place"));
        assertTrue(HttpStatusMapper.isCommandWriteRoute("POST", "/api/wechat/refund-abnormal-resolve"));
        assertTrue(HttpStatusMapper.isCommandWriteRoute("POST", "/api/waybills/issue"));
        assertFalse(HttpStatusMapper.isCommandWriteRoute("GET", "/api/commands/order.place"));
        assertFalse(HttpStatusMapper.isCommandWriteRoute("POST", "/api/auth/login"));
        assertFalse(HttpStatusMapper.isCommandWriteRoute("POST", null));
    }

    @Test
    void apiRateLimitersNormalizesKeysAndEnforcesFailureBucketLockoutCounterexamples() {
        // Key normalization
        assertEquals("unknown", ApiRateLimiters.normalizeIpKey(null));
        assertEquals("unknown", ApiRateLimiters.normalizeIpKey("   "));
        assertEquals("203.0.113.10", ApiRateLimiters.normalizeIpKey("  203.0.113.10  "));
        String longIp = "2001:db8:" + "a".repeat(220);
        String boundedIp = ApiRateLimiters.normalizeIpKey(longIp);
        assertTrue(boundedIp.length() <= LruRateLimiter.MAX_KEY_LENGTH);
        assertTrue(boundedIp.contains("#sha256:"));

        assertEquals("", ApiRateLimiters.normalizeLoginKey(null));
        assertEquals("buyer_admin@example.com", ApiRateLimiters.normalizeLoginKey("  Buyer_Admin@Example.COM "));
        String longLogin = "User_" + "X".repeat(180);
        String boundedLogin = ApiRateLimiters.normalizeLoginKey(longLogin);
        assertEquals(boundedLogin, ApiRateLimiters.normalizeLoginKey(longLogin.toLowerCase()));
        assertTrue(boundedLogin.length() <= LruRateLimiter.MAX_KEY_LENGTH);

        assertEquals("missing", ApiRateLimiters.normalizeSupplierKey(null));
        assertEquals("missing", ApiRateLimiters.normalizeSupplierKey("   "));
        assertEquals("sup-01", ApiRateLimiters.normalizeSupplierKey(" sup-01 "));

        // Auth failure-bucket lockout counterexample
        var clock = new MutableClock(Instant.parse("2026-12-02T00:00:00Z"));
        var limiters = new ApiRateLimiters(clock);
        String normalizedLogin = ApiRateLimiters.normalizeLoginKey("  Victim_User ");

        // Non-target errors release the reserved slot and must not lock out the account
        for (int attempt = 0; attempt < ApiRateLimiters.MAX_AUTH_ACCOUNT_FAILURES + 5; attempt++) {
            BusinessException ex = assertThrows(BusinessException.class,
                    () -> limiters.executeAuthLoginProtected(normalizedLogin, () -> {
                        throw new BusinessException("INVALID_JSON");
                    }));
            assertEquals("INVALID_JSON", ex.code());
        }

        // Exact threshold of INVALID_CREDENTIALS failures triggers lockout on next attempt without calling action
        AtomicInteger invoked = new AtomicInteger();
        for (int attempt = 0; attempt < ApiRateLimiters.MAX_AUTH_ACCOUNT_FAILURES; attempt++) {
            BusinessException ex = assertThrows(BusinessException.class,
                    () -> limiters.executeAuthLoginProtected(normalizedLogin, () -> {
                        invoked.incrementAndGet();
                        throw new BusinessException("INVALID_CREDENTIALS");
                    }));
            assertEquals("INVALID_CREDENTIALS", ex.code());
        }
        assertEquals(ApiRateLimiters.MAX_AUTH_ACCOUNT_FAILURES, invoked.get());

        BusinessException locked = assertThrows(BusinessException.class,
                () -> limiters.executeAuthLoginProtected(normalizedLogin, () -> {
                    invoked.incrementAndGet();
                    return "should-not-run";
                }));
        assertEquals("RATE_LIMITED", locked.code());
        assertEquals(ApiRateLimiters.MAX_AUTH_ACCOUNT_FAILURES, invoked.get(),
                "Locked-out request must fail before invoking underlying login action");

        // Advancing past the sliding failure window lifts lockout
        clock.advanceMillis(ApiRateLimiters.FAILURE_WINDOW_MS + 1L);
        assertEquals("ok", limiters.executeAuthLoginProtected(normalizedLogin, () -> "ok"));

        // Pickup failure-bucket lockout counterexample
        AtomicInteger pickupCalls = new AtomicInteger();
        for (int attempt = 0; attempt < ApiRateLimiters.MAX_PICKUP_ACTOR_FAILURES; attempt++) {
            BusinessException ex = assertThrows(BusinessException.class,
                    () -> limiters.executePickupProtected("user-1", "198.51.100.7", "merchant-1", () -> {
                        pickupCalls.incrementAndGet();
                        throw new BusinessException("INVALID_PICKUP_CODE");
                    }));
            assertEquals("INVALID_PICKUP_CODE", ex.code());
        }
        BusinessException pickupLocked = assertThrows(BusinessException.class,
                () -> limiters.executePickupProtected("user-1", "198.51.100.7", "merchant-1", () -> {
                    pickupCalls.incrementAndGet();
                    return "blocked";
                }));
        assertEquals("RATE_LIMITED", pickupLocked.code());
        assertEquals(ApiRateLimiters.MAX_PICKUP_ACTOR_FAILURES, pickupCalls.get());
    }

    @Test
    void earlyErrorEnvelopePreservesTxOutcomeUnknownOnlyOnCommandWriteRoutes() {
        var codec = new RecordJsonCodec();
        var clock = Clock.fixed(Instant.parse("2026-12-02T00:00:00Z"), ZoneOffset.UTC);
        var logs = new ArrayList<String>();
        var support = new CaseSupport(
                new MemoryUnitOfWork(),
                codec,
                new SecurityAdapter("unit-test-secret-key-at-least-32-bytes"),
                clock,
                Settings.local(),
                new StructuredJsonLogger(clock, logs::add));
        CommandCatalog catalog = mock(CommandCatalog.class);
        when(catalog.commands()).thenReturn(List.of());
        var router = new ApiRouter(support, new IdentityCases(support, null, null), null, null, null, null, catalog);

        String requestId = "req-decomp-1234";
        Map<String, String> headers = Map.of("x-request-id", requestId);

        // Command write routes MUST preserve txOutcome=UNKNOWN on early errors & oversized bodies
        for (String commandPath : List.of("/api/commands/order.place", "/api/wechat/refund-abnormal-resolve",
                "/api/waybills/issue")) {
            Response tooLarge = router.payloadTooLarge("POST", commandPath, headers, "127.0.0.1");
            assertEquals(413, tooLarge.status());
            assertEquals(requestId, tooLarge.headers().get("X-Request-Id"));
            Map<?, ?> tooLargeBody = parseJson(codec, tooLarge);
            assertEquals(requestId, tooLargeBody.get("requestId"));
            assertEquals("REQUEST_TOO_LARGE", tooLargeBody.get("code"));
            assertEquals("UNKNOWN", tooLargeBody.get("txOutcome"), commandPath);

            Response invalid = router.invalidRequest("POST", commandPath, headers, "127.0.0.1");
            assertEquals(400, invalid.status());
            assertEquals("UNKNOWN", parseJson(codec, invalid).get("txOutcome"), commandPath);

            Response preflightBadCl = router
                    .preflight("POST", commandPath, Map.of("x-request-id", requestId, "content-length", "-1"), -1L,
                            "127.0.0.1")
                    .orElseThrow();
            assertEquals(400, preflightBadCl.status());
            assertEquals("UNKNOWN", parseJson(codec, preflightBadCl).get("txOutcome"), commandPath);

            Response handleOversized = router.handle(new Request("POST", commandPath, Map.of(), headers,
                    "x".repeat(ApiRouter.DEFAULT_MAX_BODY_BYTES + 1), "127.0.0.1"));
            assertEquals(413, handleOversized.status());
            assertEquals("UNKNOWN", parseJson(codec, handleOversized).get("txOutcome"), commandPath);
        }

        // Non-command routes MUST omit txOutcome from early errors & oversized bodies
        for (String[] nonCommand : List.of(
                new String[]{"POST", "/api/auth/login"},
                new String[]{"POST", "/api/wechat/prepay"},
                new String[]{"GET", "/api/catalog"})) {
            Response tooLarge = router.payloadTooLarge(nonCommand[0], nonCommand[1], headers, "127.0.0.1");
            assertEquals(413, tooLarge.status());
            Map<?, ?> tooLargeBody = parseJson(codec, tooLarge);
            assertEquals("REQUEST_TOO_LARGE", tooLargeBody.get("code"));
            assertFalse(tooLargeBody.containsKey("txOutcome"), nonCommand[0] + " " + nonCommand[1]);

            Response invalid = router.invalidRequest(nonCommand[0], nonCommand[1], headers, "127.0.0.1");
            assertEquals(400, invalid.status());
            assertFalse(parseJson(codec, invalid).containsKey("txOutcome"), nonCommand[0] + " " + nonCommand[1]);

            Response handleOversized = router.handle(new Request(nonCommand[0], nonCommand[1], Map.of(), headers,
                    "x".repeat(ApiRouter.DEFAULT_MAX_BODY_BYTES + 1), "127.0.0.1"));
            assertEquals(413, handleOversized.status());
            assertFalse(parseJson(codec, handleOversized).containsKey("txOutcome"),
                    nonCommand[0] + " " + nonCommand[1]);
        }

        // Degraded health probe logs http.health_degraded without emitting http.request
        logs.clear();
        router.enableHealthProbe(new ApiRouter.HealthProbe() {
            @Override
            public boolean storageHealthy() {
                return false;
            }

            @Override
            public boolean diskHealthy() {
                return true;
            }

            @Override
            public boolean schedulerHealthy() {
                return true;
            }
        });
        Response health = router.handle(new Request("GET", "/api/health", Map.of(), headers, "", "127.0.0.1"));
        assertEquals(503, health.status());
        assertEquals(requestId, health.headers().get("X-Request-Id"));
        assertEquals(1, logs.size());
        Map<?, ?> healthEvent = (Map<?, ?>) codec.parse(logs.get(0));
        assertEquals("http.health_degraded", healthEvent.get("event"));
    }

    private static Map<?, ?> parseJson(RecordJsonCodec codec, Response response) {
        return (Map<?, ?>) codec.parse(new String(response.body(), StandardCharsets.UTF_8));
    }
}
