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
}
