package com.yifulu.market.app.spring;

import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.domain.fulfillment.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.WechatShippingSync;
import com.yifulu.market.domain.identity.UserAccount;
import com.yifulu.market.domain.shared.DeliveryMethod;
import com.yifulu.market.domain.trade.Delivery;
import com.yifulu.market.domain.trade.OrderLine;
import com.yifulu.market.domain.trade.RefundBudget;
import com.yifulu.market.domain.trade.TradeOrder;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest(classes = {MarketApplication.class,
        MarketApplicationTests.TestShippingConfig.class}, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class MarketApplicationTests {
    static final AtomicInteger SHIPPING_UPLOADS = new AtomicInteger();
    private static final Path TEST_ROOT = initTestRoot();

    private static Path initTestRoot() {
        try {
            Path root = Files.createTempDirectory("market-spring-boot-test-");
            Path consoleDir = root.resolve("static/console");
            Files.createDirectories(consoleDir);
            Files.writeString(consoleDir.resolve("index.html"), "<!doctype html><div id=\"console-spring\"></div>");
            return root;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("LIVE_MODE", () -> "false");
        registry.add("STORE_BACKEND", () -> "file");
        registry.add("DATA_DIR", () -> TEST_ROOT.resolve("data").toString());
        registry.add("DISK_MIN_FREE_BYTES", () -> "1024");
        registry.add("PICKUP_SECRET", () -> "spring-boot-test-pickup-secret-not-for-prod-0123456789");
        registry.add("BOOTSTRAP_ADMIN_LOGIN", () -> "");
        registry.add("TEST_PAYMENTS_ENABLED", () -> "true");
        registry.add("WECHAT_PAY_ENABLED", () -> "false");
        registry.add("WECHAT_PAY_SIMULATOR_ENABLED", () -> "false");
        registry.add("market.jobs.delay", () -> "3600000");
        registry.add("spring.web.resources.static-locations", () -> TEST_ROOT.resolve("static").toUri().toString());
    }

    @TestConfiguration
    static class TestShippingConfig {
        @Bean
        WechatShippingPort testWechatShippingPort() {
            return new WechatShippingPort() {
                @Override
                public boolean configured() {
                    return true;
                }

                @Override
                public UploadResult upload(UploadCommand command) {
                    SHIPPING_UPLOADS.incrementAndGet();
                    return new UploadResult(true, 0, "ok", "spring-rid-1");
                }
            };
        }
    }

    @LocalServerPort
    int port;

    @Autowired
    RuntimeWiring runtime;

    @Autowired
    MarketConfiguration.JobRunner jobRunner;

    @Autowired
    MarketController marketController;

    @Autowired
    org.springframework.context.ApplicationContext appContext;

    @Test
    void healthActuatorProbesConsoleHeadersAndJobRunnerWechatShippingSweep() throws Exception {
        HttpClient client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
        String base = "http://127.0.0.1:" + port;

        var healthRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/health"))
                        .header("X-Request-Id", "req-spring-probe-001")
                        .GET()
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, healthRes.statusCode());
        assertTrue(healthRes.body().contains("\"status\":\"UP\""));
        assertTrue(healthRes.body().contains("\"storageStatus\":\"UP\""));
        assertTrue(healthRes.body().contains("\"diskStatus\":\"UP\""));
        assertTrue(healthRes.body().contains("\"schedulerStatus\":\"UP\""));
        assertTrue(healthRes.body().contains("\"liveMode\":false"));
        assertEquals("req-spring-probe-001", healthRes.headers().firstValue("X-Request-Id").orElse(""));
        assertEquals("nosniff", healthRes.headers().firstValue("X-Content-Type-Options").orElse(""));
        assertEquals("no-store", healthRes.headers().firstValue("Cache-Control").orElse(""));

        for (String actuatorPath : List.of("/actuator/health", "/actuator/health/liveness",
                "/actuator/health/readiness")) {
            var actRes = client.send(
                    HttpRequest.newBuilder(URI.create(base + actuatorPath)).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, actRes.statusCode(), actuatorPath);
            assertTrue(actRes.body().contains("\"status\":\"UP\""), actuatorPath);
            assertFalse(actRes.body().contains("diskSpace"), "show-details: never must hide internal details");
            assertEquals("no-store", actRes.headers().firstValue("Cache-Control").orElse(""), actuatorPath);
            assertEquals("nosniff", actRes.headers().firstValue("X-Content-Type-Options").orElse(""), actuatorPath);
        }

        // 未公开的敏感 Actuator 端点必须不可访问
        var envRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/actuator/env")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertTrue(envRes.statusCode() == 404 || envRes.statusCode() == 403);

        // 模拟后台任务心跳超时：/api/health 与 Actuator readiness/liveness 均必须返回 503 DOWN
        jobRunner.recordHeartbeatForTest(0L);
        try {
            var degradedApi = client.send(
                    HttpRequest.newBuilder(URI.create(base + "/api/health")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(503, degradedApi.statusCode());
            assertTrue(degradedApi.body().contains("\"status\":\"DOWN\""));
            assertTrue(degradedApi.body().contains("\"schedulerStatus\":\"DOWN\""));

            var degradedActuator = client.send(
                    HttpRequest.newBuilder(URI.create(base + "/actuator/health/readiness")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(503, degradedActuator.statusCode());
            assertTrue(degradedActuator.body().contains("\"status\":\"DOWN\""));
        } finally {
            jobRunner.tick();
        }

        var redirectRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/console")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(302, redirectRes.statusCode());
        assertTrue(redirectRes.headers().firstValue("Location").orElse("").endsWith("/console/"));
        assertEquals("nosniff", redirectRes.headers().firstValue("X-Content-Type-Options").orElse(""));

        var consoleRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/console/")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, consoleRes.statusCode());
        assertTrue(consoleRes.body().contains("console-spring"));
        assertEquals("nosniff", consoleRes.headers().firstValue("X-Content-Type-Options").orElse(""));
        assertEquals("same-origin", consoleRes.headers().firstValue("Referrer-Policy").orElse(""));
        assertTrue(
                consoleRes.headers().firstValue("Content-Security-Policy").orElse("").contains("default-src 'self'"));

        SHIPPING_UPLOADS.set(0);
        Instant now = runtime.support.now();
        runtime.support.uow.transact(tx -> {
            tx.save(new UserAccount("u_spring_buyer", 0, "spring_buyer", "", "wx_spring_openid", Set.of(), true), -1);
            var line = new OrderLine("line_sp_1", "off_sp_1", "off_sp_1", 0, "Spring测试商品", 1, 1000, "TIER", "{}", "");
            var order = new TradeOrder(
                    "ord_sp_1", 0, "u_spring_buyer", "mer_sp_1", "WHOLESALE", List.of(line),
                    1000, 0, 1000, new Delivery(DeliveryMethod.SHIP, "收件人", "13812345678", "杭州测试路1号"),
                    "payee_sp", "ACTIVE", "PAID", Map.of("line_sp_1", 1), Map.of(), RefundBudget.empty(),
                    now, now.plusSeconds(3600));
            tx.save(order, -1);
            tx.save(new WechatShippingSync(
                    "wxship_sh_sp_1", 0, "u_spring_buyer", "mer_sp_1", "ord_sp_1", "sh_sp_1",
                    "pay_ord_sp_1", "420000888999", 1, "SF", "SF-SPRING-1", "PENDING", 0, "", "",
                    now.minusSeconds(5), null, now), -1);
            return null;
        });

        jobRunner.tick();

        assertEquals(1, SHIPPING_UPLOADS.get());
        var synced = runtime.support.uow.readOnly(tx -> tx.get(WechatShippingSync.class, "wxship_sh_sp_1"));
        assertEquals("SYNCED", synced.state());
        assertEquals("spring-rid-1", synced.providerTraceId());
        assertTrue(jobRunner.healthy());

        // 校验超大延迟不溢出，且含 ${...} 的高熵密钥不被 Spring 占位符解析器破坏或报错
        var maxDelayRunner = new MarketConfiguration.JobRunner(runtime, Long.MAX_VALUE);
        assertTrue(maxDelayRunner.healthy());

        var mockEnv = new org.springframework.mock.env.MockEnvironment()
                .withProperty("DB_PASSWORD", "s3cr3t${UNSET_PLACEHOLDER}${PORT}!")
                .withProperty("UNRELATED_HOST_VAR", "${ANOTHER_UNSET_VAR}");
        Map<String, String> resolved = MarketConfiguration.resolveEnvironment(mockEnv);
        assertEquals("s3cr3t${UNSET_PLACEHOLDER}${PORT}!", resolved.get("DB_PASSWORD"));
        assertEquals("${ANOTHER_UNSET_VAR}", resolved.get("UNRELATED_HOST_VAR"));

        // 校验 Slf4jDiagnosticLogAdapter 对 Throwable 异常消息与嵌套堆栈中的凭证执行脱敏
        var logbackLogger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory
                .getLogger("com.yifulu.market.diagnostic");
        var listAppender = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        listAppender.start();
        logbackLogger.addAppender(listAppender);
        try {
            var slf4jAdapter = new Slf4jDiagnosticLogAdapter();
            var sqlErr = new java.sql.SQLException(
                    "Pool connect error jdbc:mysql://app:RawSqlPass111@127.0.0.1:3306/db?password=QuerySqlPass222",
                    "28000", 1045);
            var httpErr = new IllegalStateException(
                    "WeChat HTTP failed Authorization: Bearer RawBearer333 access_token=RawWxTok444 "
                            + "{\"api_key\":\"RawApiKey555\"}",
                    sqlErr);
            slf4jAdapter.error("http.internal_error", Map.of("requestId", "req-slf4j-redact"), httpErr);

            assertEquals(1, listAppender.list.size());
            var event = listAppender.list.get(0);
            assertEquals("28000", event.getMDCPropertyMap().get("sqlState"));
            assertEquals("1045", event.getMDCPropertyMap().get("sqlErrorCode"));
            String renderedProxy = ch.qos.logback.classic.spi.ThrowableProxyUtil.asString(event.getThrowableProxy());
            assertTrue(renderedProxy.contains("java.lang.IllegalStateException"));
            assertTrue(renderedProxy.contains("java.sql.SQLException"));
            for (String secret : List.of("RawSqlPass111", "QuerySqlPass222", "RawBearer333", "RawWxTok444",
                    "RawApiKey555")) {
                assertFalse(renderedProxy.contains(secret), "Leaked secret in SLF4J stack trace: " + secret);
            }
        } finally {
            logbackLogger.detachAppender(listAppender);
            listAppender.stop();
        }
    }

    @Test
    void preBodyReadUploadAuthRejectsInvalidBearerBeforeReadingLargeBodyAndEnforces413OnNonUpload() throws Exception {
        HttpClient client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
        String base = "http://127.0.0.1:" + port;

        // 1) 真实 HTTP 验证：伪造 Bearer 令牌携带 1,000,000 字节请求体访问 evidence.upload 返回 401 UNAUTHORIZED（绝非 413 或放行）
        byte[] oneMegabytePayload = ("{\"mediaType\":\"image/png\",\"purpose\":\"AFTERSALES\",\"base64\":\""
                + "A".repeat(1_000_000) + "\"}").getBytes(java.nio.charset.StandardCharsets.UTF_8);
        var unauthUploadRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/commands/evidence.upload"))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer fake-invalid-token")
                        .header("Idempotency-Key", "idem-fake-upload-1mb")
                        .header("X-Request-Id", "req-upload-unauth-401")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(oneMegabytePayload))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(401, unauthUploadRes.statusCode());
        assertTrue(unauthUploadRes.body().contains("\"code\":\"UNAUTHORIZED\""));
        assertEquals("req-upload-unauth-401", unauthUploadRes.headers().firstValue("X-Request-Id").orElse(""));
        assertEquals("no-store", unauthUploadRes.headers().firstValue("Cache-Control").orElse(""));
        assertEquals("nosniff", unauthUploadRes.headers().firstValue("X-Content-Type-Options").orElse(""));

        // 2) 真实 HTTP 验证：非上传路由 /api/auth/login 携带 300,000 字节请求体立即返回 413 REQUEST_TOO_LARGE
        byte[] oversizedLoginPayload = ("{\"login\":\"" + "x".repeat(300_000) + "\",\"password\":\"secret\"}")
                .getBytes(java.nio.charset.StandardCharsets.UTF_8);
        var tooLargeLoginRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/auth/login"))
                        .header("Content-Type", "application/json")
                        .header("X-Request-Id", "req-login-oversize-413")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(oversizedLoginPayload))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(413, tooLargeLoginRes.statusCode());
        assertTrue(tooLargeLoginRes.body().contains("\"code\":\"REQUEST_TOO_LARGE\""));
        assertEquals("req-login-oversize-413", tooLargeLoginRes.headers().firstValue("X-Request-Id").orElse(""));
        assertEquals("no-store", tooLargeLoginRes.headers().firstValue("Cache-Control").orElse(""));
        assertEquals("nosniff", tooLargeLoginRes.headers().firstValue("X-Content-Type-Options").orElse(""));

        // 2b) P0 防绕过验证：禁用 FormContentFilter 与 MultipartAutoConfiguration 后，
        // PUT application/x-www-form-urlencoded (300KB) 与 POST multipart/form-data (1MB / 300KB) 绝不提前解析大包体
        assertTrue(appContext.getBeansOfType(org.springframework.web.filter.FormContentFilter.class).isEmpty(),
                "FormContentFilter must be disabled so PUT/PATCH form bodies cannot be buffered before MarketController");
        byte[] formPutBody = ("field=" + "F".repeat(300_000)).getBytes(java.nio.charset.StandardCharsets.UTF_8);
        var putFormRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/commands/evidence.upload"))
                        .header("Content-Type", "application/x-www-form-urlencoded")
                        .PUT(HttpRequest.BodyPublishers.ofByteArray(formPutBody))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(413, putFormRes.statusCode());
        assertTrue(putFormRes.body().contains("\"code\":\"REQUEST_TOO_LARGE\""));

        byte[] multipart1Mb = ("-----test\r\nContent-Disposition: form-data; name=\"file\"\r\n\r\n"
                + "M".repeat(1_000_000) + "\r\n-----test--\r\n").getBytes(java.nio.charset.StandardCharsets.UTF_8);
        var multipartUploadUnauth = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/commands/evidence.upload"))
                        .header("Content-Type", "multipart/form-data; boundary=---test")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(multipart1Mb))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(401, multipartUploadUnauth.statusCode());
        assertTrue(multipartUploadUnauth.body().contains("\"code\":\"UNAUTHORIZED\""));

        byte[] multipart300Kb = ("-----test\r\nContent-Disposition: form-data; name=\"login\"\r\n\r\n"
                + "L".repeat(300_000) + "\r\n-----test--\r\n").getBytes(java.nio.charset.StandardCharsets.UTF_8);
        var multipartLogin413 = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/auth/login"))
                        .header("Content-Type", "multipart/form-data; boundary=---test")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(multipart300Kb))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(413, multipartLogin413.statusCode());
        assertTrue(multipartLogin413.body().contains("\"code\":\"REQUEST_TOO_LARGE\""));

        // 3) 零字节流读取探针验证：MarketController 在前置鉴权失败或 Content-Length 超限时绝不触碰 getInputStream() 且带 Connection: close
        var streamTouches = new AtomicInteger();
        var unauthServletReq = zeroReadGuardRequest("POST", "/api/commands/evidence.upload", 1_000_000L,
                "127.0.0.1", Map.of("Authorization", "Bearer fake-invalid-token", "Content-Length", "1000000"),
                streamTouches);
        var directUnauth = marketController.handle(unauthServletReq);
        assertEquals(401, directUnauth.getStatusCode().value());
        assertEquals("close", directUnauth.getHeaders().getFirst(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(), "getInputStream() must NEVER be called for unauthenticated upload");

        var oversizeUploadReq = zeroReadGuardRequest("POST", "/api/commands/evidence.upload", 4_000_001L,
                "127.0.0.1", Map.of("Authorization", "Bearer fake-invalid-token", "Content-Length", "4000001"),
                streamTouches);
        var directUpload413 = marketController.handle(oversizeUploadReq);
        assertEquals(413, directUpload413.getStatusCode().value());
        assertEquals("close", directUpload413.getHeaders().getFirst(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(), "getInputStream() must NEVER be called when Content-Length > 4MB");

        var oversizeNonUploadReq = zeroReadGuardRequest("POST", "/api/auth/login", 300_000L,
                "127.0.0.1", Map.of("Content-Length", "300000"), streamTouches);
        var directLogin413 = marketController.handle(oversizeNonUploadReq);
        assertEquals(413, directLogin413.getStatusCode().value());
        assertEquals("close", directLogin413.getHeaders().getFirst(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(), "getInputStream() must NEVER be called when Content-Length > 256KB");

        // 4) 合法会话正常完成 evidence.upload HTTP 调用
        var validSession = runtime.identity.register("spring_upload_user", "StrongUploadPass!123");
        String pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=";
        String validUploadJson = "{\"mediaType\":\"image/png\",\"base64\":\"" + pngBase64
                + "\",\"purpose\":\"AFTERSALES\"}";
        var okUploadRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/commands/evidence.upload"))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer " + validSession.token())
                        .header("Idempotency-Key", "idem-valid-upload-spring")
                        .POST(HttpRequest.BodyPublishers.ofString(validUploadJson))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, okUploadRes.statusCode());
        assertTrue(okUploadRes.body().contains("\"purpose\":\"AFTERSALES\""));
    }

    private static jakarta.servlet.http.HttpServletRequest zeroReadGuardRequest(String method, String uri,
            long contentLength, String remoteAddr, Map<String, String> headers, AtomicInteger streamTouches) {
        var ciHeaders = new java.util.TreeMap<String, String>(String.CASE_INSENSITIVE_ORDER);
        ciHeaders.putAll(headers);
        return (jakarta.servlet.http.HttpServletRequest) java.lang.reflect.Proxy.newProxyInstance(
                MarketApplicationTests.class.getClassLoader(),
                new Class<?>[]{jakarta.servlet.http.HttpServletRequest.class},
                (proxy, m, args) -> switch (m.getName()) {
                    case "getMethod" -> method;
                    case "getRequestURI" -> uri;
                    case "getQueryString" -> null;
                    case "getRemoteAddr" -> remoteAddr;
                    case "getContentLengthLong" -> contentLength;
                    case "getContentLength" -> contentLength > Integer.MAX_VALUE ? -1 : (int) contentLength;
                    case "getHeaderNames" -> java.util.Collections.enumeration(ciHeaders.keySet());
                    case "getHeader" -> ciHeaders.get((String) args[0]);
                    case "getHeaders" -> {
                        String val = ciHeaders.get((String) args[0]);
                        yield java.util.Collections.enumeration(val == null ? List.of() : List.of(val));
                    }
                    case "getInputStream" -> {
                        streamTouches.incrementAndGet();
                        throw new AssertionError("ServletInputStream should not be accessed before preflight passes");
                    }
                    default -> throw new UnsupportedOperationException("Unexpected call: " + m.getName());
                });
    }
}
