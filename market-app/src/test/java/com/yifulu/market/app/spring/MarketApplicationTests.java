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
    void healthConsoleHeadersAndJobRunnerWechatShippingSweep() throws Exception {
        HttpClient client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
        String base = "http://127.0.0.1:" + port;

        var healthRes = client.send(
                HttpRequest.newBuilder(URI.create(base + "/api/health")).GET().build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, healthRes.statusCode());
        assertTrue(healthRes.body().contains("\"status\":\"UP\""));
        assertTrue(healthRes.body().contains("\"liveMode\":false"));
        assertEquals("nosniff", healthRes.headers().firstValue("X-Content-Type-Options").orElse(""));
        assertEquals("no-store", healthRes.headers().firstValue("Cache-Control").orElse(""));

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
    }
}
