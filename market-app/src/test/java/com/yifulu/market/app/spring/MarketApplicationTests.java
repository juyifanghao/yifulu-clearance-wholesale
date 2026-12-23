package com.yifulu.market.app.spring;

import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.trigger.http.ApiRequestPreflightFilter;
import com.yifulu.market.trigger.job.OrderExpirationJob;
import com.yifulu.market.trigger.job.RetentionCleanupJob;
import com.yifulu.market.trigger.job.SchedulerHeartbeat;
import com.yifulu.market.trigger.job.WechatReconcileJob;
import com.yifulu.market.trigger.job.WechatShippingSyncJob;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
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
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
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
@AutoConfigureObservability(tracing = false)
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
        registry.add("STORE_BACKEND", () -> "mysql-v2");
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
        CatalogUnitOfWork testCatalogUnitOfWork() {
            return new MemoryUnitOfWork();
        }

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
    CaseRuntime caseRuntime;

    @Autowired
    CatalogUnitOfWork uow;

    @Autowired
    IdentityCases identityCases;

    @Autowired
    AuthorizationCases authorizationCases;

    @Autowired
    ReliabilityJobs reliabilityJobs;

    @Autowired
    WechatShippingSyncCases wechatShippingSyncCases;

    @Autowired
    DiagnosticLogPort diagnosticLogPort;

    @Autowired
    SchedulerHeartbeat schedulerHeartbeat;

    @Autowired
    OrderExpirationJob orderExpirationJob;

    @Autowired
    WechatReconcileJob wechatReconcileJob;

    @Autowired
    WechatShippingSyncJob wechatShippingSyncJob;

    @Autowired
    RetentionCleanupJob retentionCleanupJob;

    @Autowired
    ApiRequestPreflightFilter preflightFilter;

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

        // 未公开的敏感 Actuator 端点必须不可访问（保持 404 关闭）
        var envRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/actuator/env")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(404, envRes.statusCode());

        // /actuator/prometheus 暴露核心健康指标并强制保留安全响应头
        var promRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/actuator/prometheus")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, promRes.statusCode());
        assertEquals("no-store", promRes.headers().firstValue("Cache-Control").orElse(""));
        assertEquals("nosniff", promRes.headers().firstValue("X-Content-Type-Options").orElse(""));
        String promBody = promRes.body();
        assertTrue(promBody.contains("market_health_storage{"), promBody);
        assertTrue(promBody.contains("market_health_disk{"), promBody);
        assertTrue(promBody.contains("market_health_scheduler{"), promBody);
        assertTrue(promBody.contains("market_wechat_shipping_dead_transitions{"), promBody);
        assertTrue(promBody.contains("application=\"yifulu-clearance-wholesale\""), promBody);
        assertTrue(promBody.matches("(?s).*market_health_scheduler\\{[^}]*\\}\\s+1\\.0\\b.*"), promBody);

        // 模拟后台任务心跳超时：/api/health 与 Actuator readiness/liveness 均必须返回 503 DOWN，Prometheus 调度指标跌落至 0.0
        schedulerHeartbeat.recordHeartbeatForTest(0L);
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

            var degradedProm = client.send(
                    HttpRequest.newBuilder(URI.create(base + "/actuator/prometheus")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, degradedProm.statusCode());
            assertTrue(degradedProm.body().matches("(?s).*market_health_scheduler\\{[^}]*\\}\\s+0\\.0\\b.*"),
                    degradedProm.body());
        } finally {
            orderExpirationJob.run();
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
        Instant now = caseRuntime.now();
        uow.transact(tx -> {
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

        wechatShippingSyncJob.run();

        assertEquals(1, SHIPPING_UPLOADS.get());
        var synced = uow.readOnly(tx -> tx.get(WechatShippingSync.class, "wxship_sh_sp_1"));
        assertEquals("SYNCED", synced.state());
        assertEquals("spring-rid-1", synced.providerTraceId());
        assertTrue(schedulerHeartbeat.healthy());

        // 验证旧单机装配壳与旧路由 Bean 已彻底退出 Spring 容器
        assertFalse(appContext.containsBean("apiRouter"));
        assertFalse(appContext.containsBean("commandCatalog"));
        assertFalse(appContext.containsBean("runtime"));
        assertTrue(appContext.getBeansOfType(MarketHealthMonitor.class).size() == 1);

        // 校验超大延迟不溢出，且含 ${...} 的高熵密钥不被 Spring 占位符解析器破坏或报错
        var maxDelayHeartbeat = new SchedulerHeartbeat(diagnosticLogPort, Long.MAX_VALUE);
        assertTrue(maxDelayHeartbeat.healthy());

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

        // 3) 零字节流读取探针验证：ApiRequestPreflightFilter 在前置鉴权失败或 Content-Length 超限时绝不触碰 getInputStream() 且带 Connection: close
        var streamTouches = new AtomicInteger();
        var unauthServletReq = zeroReadGuardRequest("POST", "/api/commands/evidence.upload", 1_000_000L,
                "127.0.0.1", Map.of("Authorization", "Bearer fake-invalid-token", "Content-Length", "1000000"),
                streamTouches);
        var directUnauth = runPreflightReject(unauthServletReq);
        assertEquals(401, directUnauth.getStatus());
        assertEquals("close", directUnauth.getHeader(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(), "getInputStream() must NEVER be called for unauthenticated upload");

        long overUploadLimit = com.yifulu.market.trigger.HttpStatusMapper.UPLOAD_MAX_BODY_BYTES + 1L;
        var oversizeUploadReq = zeroReadGuardRequest("POST", "/api/commands/evidence.upload", overUploadLimit,
                "127.0.0.1", Map.of("Authorization", "Bearer fake-invalid-token",
                        "Content-Length", Long.toString(overUploadLimit)),
                streamTouches);
        var directUpload413 = runPreflightReject(oversizeUploadReq);
        assertEquals(413, directUpload413.getStatus());
        assertEquals("close", directUpload413.getHeader(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(),
                "getInputStream() must NEVER be called when Content-Length > UPLOAD_MAX_BODY_BYTES");

        var oversizeNonUploadReq = zeroReadGuardRequest("POST", "/api/auth/login", 300_000L,
                "127.0.0.1", Map.of("Content-Length", "300000"), streamTouches);
        var directLogin413 = runPreflightReject(oversizeNonUploadReq);
        assertEquals(413, directLogin413.getStatus());
        assertEquals("close", directLogin413.getHeader(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(), "getInputStream() must NEVER be called when Content-Length > 256KB");

        // 4) 合法会话正常完成 evidence.upload HTTP 调用
        var validSession = identityCases.register("spring_upload_user", "StrongUploadPass!123");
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

    @Test
    void reconcilePreBodyAuthBlocksUnauthAndBuyerAndAllows5000RowFinancePost() throws Exception {
        HttpClient client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
        String base = "http://127.0.0.1:" + port;

        byte[] halfMegabyteReconcile = ("{\"merchantId\":\"mer_x\",\"sourceReference\":\"UNAUTH-500KB\",\"rows\":[{\"providerTradeNo\":\""
                + "T".repeat(500_000) + "\",\"paidCents\":100,\"refundedCents\":0}]}")
                .getBytes(java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(halfMegabyteReconcile.length > 500_000);

        // 1) Real HTTP: unauthenticated 500 KB POST /api/commands/finance.reconcile -> 401 UNAUTHORIZED (not 413)
        var unauthHttp = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/commands/finance.reconcile"))
                        .header("Content-Type", "application/json")
                        .header("Idempotency-Key", "idem-recon-unauth-500kb")
                        .header("X-Request-Id", "req-recon-unauth-401")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(halfMegabyteReconcile))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(401, unauthHttp.statusCode());
        assertTrue(unauthHttp.body().contains("\"code\":\"UNAUTHORIZED\""));
        assertEquals("req-recon-unauth-401", unauthHttp.headers().firstValue("X-Request-Id").orElse(""));

        // 2) Zero-read stream guard: unauthenticated & >2MiB on /api/commands/finance.reconcile read 0 body bytes
        var streamTouches = new AtomicInteger();
        var unauthGuardReq = zeroReadGuardRequest("POST", "/api/commands/finance.reconcile", 500_000L,
                "127.0.0.1", Map.of("Content-Length", "500000"), streamTouches);
        var directUnauth = runPreflightReject(unauthGuardReq);
        assertEquals(401, directUnauth.getStatus());
        assertEquals("close", directUnauth.getHeader(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(), "getInputStream() must NEVER be called for unauthenticated reconcile");

        var oversizeReconReq = zeroReadGuardRequest("POST", "/api/commands/finance.reconcile",
                HttpStatusMapper.RECONCILE_MAX_BODY_BYTES + 1L,
                "127.0.0.1",
                Map.of("Content-Length",
                        Long.toString(HttpStatusMapper.RECONCILE_MAX_BODY_BYTES + 1L)),
                streamTouches);
        var directOversize = runPreflightReject(oversizeReconReq);
        assertEquals(413, directOversize.getStatus());
        assertEquals("close", directOversize.getHeader(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(), "getInputStream() must NEVER be called when Content-Length > 2MiB");

        // 3) Buyer session (no platform.reconciliation.read): 500 KB HTTP -> 403 FORBIDDEN & 0 body bytes read
        var buyerSession = identityCases.register("spring_recon_buyer_56", "StrongBuyerPass!56");
        var buyerGuardReq = zeroReadGuardRequest("POST", "/api/commands/finance.reconcile", 500_000L,
                "127.0.0.1",
                Map.of("Authorization", "Bearer " + buyerSession.token(), "Content-Length", "500000"),
                streamTouches);
        var directBuyer403 = runPreflightReject(buyerGuardReq);
        assertEquals(403, directBuyer403.getStatus());
        assertEquals("close", directBuyer403.getHeader(org.springframework.http.HttpHeaders.CONNECTION));
        assertEquals(0, streamTouches.get(), "getInputStream() must NEVER be called for non-finance reconcile");

        var buyerHttp = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/commands/finance.reconcile"))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer " + buyerSession.token())
                        .header("Idempotency-Key", "idem-recon-buyer-500kb")
                        .header("X-Request-Id", "req-recon-buyer-403")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(halfMegabyteReconcile))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(403, buyerHttp.statusCode());
        assertTrue(buyerHttp.body().contains("\"code\":\"FORBIDDEN\""));

        // 4) Authenticated Finance user: real 5,000-row (>600 KB) JSON HTTP POST /api/commands/finance.reconcile -> 200 OK
        var financeSession = identityCases.register("spring_recon_finance_56", "StrongFinancePass!56");
        String merchantId = "mer_spring_pr56_5k";
        uow.transact(tx -> {
            var u = tx.getForUpdate(UserAccount.class, financeSession.userId());
            tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), u.openId(),
                    Set.of("FINANCE"), true), u.version());
            authorizationCases.replacePresetRoles(tx, u.id(), "PLATFORM", "", Set.of("FINANCE"));
            if (tx.find(com.yifulu.market.domain.merchant.model.aggregate.Merchant.class, merchantId).isEmpty()) {
                tx.save(new com.yifulu.market.domain.merchant.model.aggregate.Merchant(
                        merchantId, 0, buyerSession.userId(), "对账五千行压测商家", "qual-56", Set.of("GENERAL"),
                        Map.of(), "ACTIVE", "审批通过", "payee_spring_5k", false,
                        com.yifulu.market.domain.shared.model.valobj.SellerType.MERCHANT), -1);
            }
            return null;
        });

        var sb = new StringBuilder(900_000);
        sb.append("{\"merchantId\":\"").append(merchantId)
                .append("\",\"sourceReference\":\"SPRING-5K-RECON-PR56\"")
                .append(",\"periodStart\":\"2026-11-26T00:00:00Z\"")
                .append(",\"periodEnd\":\"2026-11-27T00:00:00Z\"")
                .append(",\"channel\":\"BANK\",\"payeeRef\":\"payee_spring_5k\",\"rows\":[");
        for (int i = 0; i < 5_000; i++) {
            if (i > 0) {
                sb.append(',');
            }
            sb.append("{\"providerTradeNo\":\"BANK_SPRING_5K_TX_").append(String.format("%05d", i))
                    .append("\",\"paidCents\":").append(10_000 + i)
                    .append(",\"refundedCents\":0,\"entryType\":\"PAYMENT\",\"channel\":\"BANK\",")
                    .append("\"payeeRef\":\"payee_spring_5k\",\"occurredAt\":\"2026-11-26T08:00:00Z\"}");
        }
        sb.append("]}");
        byte[] payload5k = sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(payload5k.length > 600_000, "5,000-row JSON payload must exceed 600 KB; actual=" + payload5k.length);
        assertTrue(payload5k.length <= HttpStatusMapper.RECONCILE_MAX_BODY_BYTES);

        var ok5kRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/commands/finance.reconcile"))
                        .header("Content-Type", "application/json")
                        .header("Authorization", "Bearer " + financeSession.token())
                        .header("Idempotency-Key", "idem-recon-finance-5k-ok")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(payload5k))
                        .build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, ok5kRes.statusCode(), () -> "Expected 200 OK for 5k reconcile, got: " + ok5kRes.body());
        assertTrue(ok5kRes.body().contains("\"sourceReference\":\"SPRING-5K-RECON-PR56\""));
        assertTrue(ok5kRes.body().contains("\"status\":\"MISMATCH_DETECTED\""));
    }

    @Test
    void healthMonitorBindsMetricsIdempotentlyAndScrapesWithoutBlockingUnderDegradation() throws Exception {
        var registry = new io.micrometer.core.instrument.simple.SimpleMeterRegistry();
        var probeStarted = new java.util.concurrent.CountDownLatch(1);
        var releaseProbe = new java.util.concurrent.CountDownLatch(1);
        var storageProbeCalls = new AtomicInteger();
        var diskProbeCalls = new AtomicInteger();
        var schedulerHealthy = new java.util.concurrent.atomic.AtomicBoolean(true);

        CatalogUnitOfWork stalledUow = new CatalogUnitOfWork() {
            @Override
            public <T> T transact(java.util.function.Function<com.yifulu.market.domain.shared.Repository, T> work) {
                throw new UnsupportedOperationException();
            }

            @Override
            public <T> T readCatalog(
                    java.util.function.Function<com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository, T> work) {
                throw new UnsupportedOperationException();
            }

            @Override
            public boolean healthy() {
                storageProbeCalls.incrementAndGet();
                probeStarted.countDown();
                try {
                    releaseProbe.await(5, java.util.concurrent.TimeUnit.SECONDS);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                }
                return false;
            }
        };

        var stalledStorage = new com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort() {
            @Override
            public String putObject(StorageVisibility visibility, String logicalKey, byte[] bytes,
                    String contentType) {
                throw new UnsupportedOperationException();
            }

            @Override
            public byte[] getObject(StorageVisibility visibility, String objectKey) {
                throw new UnsupportedOperationException();
            }

            @Override
            public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
                throw new UnsupportedOperationException();
            }

            @Override
            public PresignedDownloadUrl presignDownload(StorageVisibility visibility, String objectKey,
                    java.time.Duration ttl) {
                throw new UnsupportedOperationException();
            }

            @Override
            public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
                throw new UnsupportedOperationException();
            }

            @Override
            public boolean healthy() {
                diskProbeCalls.incrementAndGet();
                return false;
            }
        };

        try (var monitor = new MarketHealthMonitor(stalledUow, stalledStorage)) {
            monitor.attachSchedulerHeartbeat(schedulerHealthy::get);
            monitor.bindMetrics(null);
            monitor.bindMetrics(registry);
            monitor.bindMetrics(registry);

            assertEquals(1, registry.find("market.health.storage").gauges().size());
            assertEquals(1, registry.find("market.health.disk").gauges().size());
            assertEquals(1, registry.find("market.health.scheduler").gauges().size());

            var storageGauge = registry.get("market.health.storage").gauge();
            var diskGauge = registry.get("market.health.disk").gauge();
            var schedulerGauge = registry.get("market.health.scheduler").gauge();

            long startNanos = System.nanoTime();
            double initialStorage = storageGauge.value();
            double initialDisk = diskGauge.value();
            double initialScheduler = schedulerGauge.value();
            long scrapeElapsedMillis = java.util.concurrent.TimeUnit.NANOSECONDS
                    .toMillis(System.nanoTime() - startNanos);

            assertTrue(scrapeElapsedMillis < 250,
                    "Prometheus gauge scrape must never block on slow DB/S3 probes, elapsed="
                            + scrapeElapsedMillis + "ms");
            assertEquals(1.0, initialStorage);
            assertEquals(1.0, initialDisk);
            assertEquals(1.0, initialScheduler);

            assertTrue(probeStarted.await(2, java.util.concurrent.TimeUnit.SECONDS));
            // Multiple scrapes while refresh is in-flight must remain non-blocking and single-flight
            assertEquals(1.0, storageGauge.value());
            assertEquals(1.0, diskGauge.value());
            assertEquals(1, storageProbeCalls.get());

            schedulerHealthy.set(false);
            assertEquals(0.0, schedulerGauge.value());

            releaseProbe.countDown();
            long deadlineNanos = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(2);
            while ((storageGauge.value() != 0.0 || diskGauge.value() != 0.0)
                    && System.nanoTime() < deadlineNanos) {
                Thread.sleep(10);
            }
            assertEquals(0.0, storageGauge.value());
            assertEquals(0.0, diskGauge.value());
            assertEquals(1, diskProbeCalls.get());

            monitor.close();
            assertEquals(0.0, storageGauge.value());
            assertEquals(0.0, diskGauge.value());
            assertEquals(0.0, schedulerGauge.value());
        } finally {
            releaseProbe.countDown();
        }
    }

    private org.springframework.mock.web.MockHttpServletResponse runPreflightReject(
            jakarta.servlet.http.HttpServletRequest request) throws Exception {
        var response = new org.springframework.mock.web.MockHttpServletResponse();
        preflightFilter.doFilter(request, response, (req, res) -> {
            throw new AssertionError("FilterChain must NOT be invoked when preflight rejects request");
        });
        return response;
    }

    private static jakarta.servlet.http.HttpServletRequest zeroReadGuardRequest(String method, String uri,
            long contentLength, String remoteAddr, Map<String, String> headers, AtomicInteger streamTouches) {
        var ciHeaders = new java.util.TreeMap<String, String>(String.CASE_INSENSITIVE_ORDER);
        ciHeaders.putAll(headers);
        var attributes = new java.util.HashMap<String, Object>();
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
                    case "getDispatcherType" -> jakarta.servlet.DispatcherType.REQUEST;
                    case "getAttribute" -> attributes.get((String) args[0]);
                    case "setAttribute" -> {
                        attributes.put((String) args[0], args[1]);
                        yield null;
                    }
                    case "removeAttribute" -> {
                        attributes.remove((String) args[0]);
                        yield null;
                    }
                    case "getInputStream" -> {
                        streamTouches.incrementAndGet();
                        throw new AssertionError("ServletInputStream should not be accessed before preflight passes");
                    }
                    default -> throw new UnsupportedOperationException("Unexpected call: " + m.getName());
                });
    }
}
