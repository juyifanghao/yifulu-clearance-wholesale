package com.yifulu.market.app.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.handler;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.http.AuthController;
import com.yifulu.market.trigger.http.CommandController;
import com.yifulu.market.trigger.http.PlatformOpsController;
import com.yifulu.market.trigger.http.PublicCatalogController;
import com.yifulu.market.trigger.http.QueryResourceController;
import com.yifulu.market.trigger.http.WechatLogisticsController;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/**
 * 原生 Spring MVC {@code @RestController} 路由与预检过滤链 MockMvc 验证：
 * 证明不存在 {@code /api/**} 兜底映射，全部核心路由由对应领域控制器直接分发，
 * 且完整保持 JSON 信封、错误码、幂等回放、二进制流与预检拒绝契约。
 */
@SpringBootTest(classes = {MarketApplication.class, MarketSpringMvcControllersTest.TestConfig.class})
@AutoConfigureMockMvc
class MarketSpringMvcControllersTest {
    private static final Path TEST_ROOT = initTestRoot();
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String PNG_1X1_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=";

    private static Path initTestRoot() {
        try {
            return Files.createTempDirectory("market-spring-mvc-mock-test-");
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        registry.add("LIVE_MODE", () -> "false");
        registry.add("STORE_BACKEND", () -> "mysql-v2");
        registry.add("DATA_DIR", () -> TEST_ROOT.resolve("data").toString());
        registry.add("DISK_MIN_FREE_BYTES", () -> "1024");
        registry.add("PICKUP_SECRET", () -> "spring-mvc-mock-test-pickup-secret-0123456789abcdef");
        registry.add("BOOTSTRAP_ADMIN_LOGIN", () -> "");
        registry.add("TEST_PAYMENTS_ENABLED", () -> "true");
        registry.add("WECHAT_PAY_ENABLED", () -> "false");
        registry.add("WECHAT_PAY_SIMULATOR_ENABLED", () -> "false");
        registry.add("market.jobs.delay", () -> "3600000");
    }

    @TestConfiguration
    static class TestConfig {
        @Bean
        CatalogUnitOfWork testCatalogUnitOfWork() {
            return new MemoryUnitOfWork();
        }
    }

    @Autowired
    MockMvc mockMvc;

    @Autowired
    RuntimeWiring runtime;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    RequestMappingHandlerMapping handlerMapping;

    @Test
    void handlerMappingContainsExplicitDomainControllersAndZeroApiCatchAll() {
        Set<String> registeredPatterns = handlerMapping.getHandlerMethods().keySet().stream()
                .flatMap(info -> info.getPatternValues().stream())
                .collect(Collectors.toSet());

        assertFalse(registeredPatterns.contains("/api/**"),
                "Legacy /api/** catch-all mapping must not exist in Spring MVC");

        for (String requiredPattern : Set.of(
                "/api/health",
                "/api/categories",
                "/api/catalog",
                "/api/catalog/{listingId}",
                "/api/shops/{merchantId}",
                "/api/shops/{merchantId}/logo",
                "/api/media/{listingId}/{evidenceId}",
                "/api/auth/register",
                "/api/auth/login",
                "/api/auth/wechat",
                "/api/auth/logout",
                "/api/commands/{commandName}",
                "/api/me",
                "/api/dashboard",
                "/api/cart",
                "/api/command-receipts",
                "/api/query",
                "/api/reports/supplier-reconciliation",
                "/api/resources/{view}/{id}",
                "/api/orders/{orderId}/aftersales-pools",
                "/api/order-media/{orderId}/{evidenceId}",
                "/api/evidence/{id}",
                "/api/wechat/notify/{accountKey}",
                "/api/wechat/simulator/pay",
                "/api/wechat/prepay",
                "/api/wechat/query",
                "/api/wechat/close",
                "/api/wechat/refund",
                "/api/wechat/refund-abnormal-resolve",
                "/api/supplier-api/shipments",
                "/api/suppliers/{supplierId}/api-key",
                "/api/pickup-code/lookup",
                "/api/pickup-code/{shipmentId}",
                "/api/shipments/{shipmentId}/tracking",
                "/api/waybills/issue",
                "/api/admin/run-jobs",
                "/api/admin/pii-encryption-status",
                "/api/admin/reencrypt-pii")) {
            assertTrue(registeredPatterns.contains(requiredPattern),
                    "Missing explicit Spring MVC mapping: " + requiredPattern);
        }

        Set<Class<?>> controllerClasses = handlerMapping.getHandlerMethods().values().stream()
                .map(hm -> hm.getBeanType())
                .collect(Collectors.toSet());
        assertTrue(controllerClasses.contains(PublicCatalogController.class));
        assertTrue(controllerClasses.contains(AuthController.class));
        assertTrue(controllerClasses.contains(CommandController.class));
        assertTrue(controllerClasses.contains(QueryResourceController.class));
        assertTrue(controllerClasses.contains(WechatLogisticsController.class));
        assertTrue(controllerClasses.contains(PlatformOpsController.class));
    }

    @Test
    void nativeSpringMvcRoutesPublicAuthCommandsQueriesResourcesAdminAndWechatEndToEnd() throws Exception {
        // 1. Public catalog & health routes -> PublicCatalogController
        mockMvc.perform(get("/api/health").header("X-Request-Id", "req-mvc-health-1"))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(PublicCatalogController.class))
                .andExpect(header().string("X-Request-Id", "req-mvc-health-1"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.requestId").value("req-mvc-health-1"))
                .andExpect(jsonPath("$.data.status").value("UP"));

        mockMvc.perform(get("/api/categories").queryParam("scene", "CLEARANCE"))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(PublicCatalogController.class))
                .andExpect(jsonPath("$.data").isArray());

        mockMvc.perform(get("/api/catalog").queryParam("scene", "CLEARANCE"))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(PublicCatalogController.class))
                .andExpect(jsonPath("$.data.items").isArray());

        // 2. Auth lifecycle -> AuthController
        var registerResult = mockMvc.perform(post("/api/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Request-Id", "req-mvc-reg-001")
                .content("{\"login\":\"mvc_buyer_user\",\"password\":\"StrongMvcPass!123\"}"))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(AuthController.class))
                .andExpect(header().string("X-Request-Id", "req-mvc-reg-001"))
                .andExpect(jsonPath("$.data.token").isNotEmpty())
                .andReturn();
        JsonNode regJson = JSON.readTree(registerResult.getResponse().getContentAsString(StandardCharsets.UTF_8));
        String buyerToken = regJson.at("/data/token").asText();
        String buyerUserId = regJson.at("/data/userId").asText();

        mockMvc.perform(post("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"login\":\"mvc_buyer_user\",\"password\":\"StrongMvcPass!123\"}"))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(AuthController.class))
                .andExpect(jsonPath("$.data.token").isNotEmpty());

        // 3. Authenticated read routes -> QueryResourceController
        mockMvc.perform(get("/api/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .header("X-Request-Id", "req-mvc-me-0001"))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(header().string("X-Request-Id", "req-mvc-me-0001"))
                .andExpect(jsonPath("$.data.id").value(buyerUserId))
                .andExpect(jsonPath("$.data.login").value("mvc_buyer_user"));

        mockMvc.perform(get("/api/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        // 4. Command execution + idempotency replay + resource/binary read -> CommandController & QueryResourceController
        String uploadBody = "{\"mediaType\":\"image/png\",\"base64\":\"" + PNG_1X1_BASE64
                + "\",\"purpose\":\"AFTERSALES\"}";
        var uploadResult = mockMvc.perform(post("/api/commands/evidence.upload")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .header("Idempotency-Key", "idem-mvc-evidence-01")
                .header("X-Request-Id", "req-mvc-cmd-001")
                .content(uploadBody))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(CommandController.class))
                .andExpect(header().string("X-Request-Id", "req-mvc-cmd-001"))
                .andExpect(jsonPath("$.txOutcome").value("COMMITTED"))
                .andExpect(jsonPath("$.replayed").value(false))
                .andExpect(jsonPath("$.data.purpose").value("AFTERSALES"))
                .andReturn();
        String evidenceId = JSON.readTree(uploadResult.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .at("/data/id").asText();

        mockMvc.perform(post("/api/commands/evidence.upload")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .header("Idempotency-Key", "idem-mvc-evidence-01")
                .content(uploadBody))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(CommandController.class))
                .andExpect(jsonPath("$.txOutcome").value("COMMITTED"))
                .andExpect(jsonPath("$.replayed").value(true))
                .andExpect(jsonPath("$.data.id").value(evidenceId));

        mockMvc.perform(get("/api/evidence/{id}", evidenceId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(content().contentType("image/png"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"));

        mockMvc.perform(get("/api/resources/{view}/{id}", "orders", "nonexistent_order")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isNotFound())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));

        mockMvc.perform(post("/api/commands/no.such.command")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .content("{}"))
                .andExpect(status().isNotFound())
                .andExpect(handler().handlerType(CommandController.class))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.txOutcome").value("UNKNOWN"));

        // 5. WeChat & Logistics routes -> WechatLogisticsController
        mockMvc.perform(post("/api/wechat/simulator/pay")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"paymentId\":\"pay_1\",\"outcome\":\"SUCCESS\"}"))
                .andExpect(status().isNotFound())
                .andExpect(handler().handlerType(WechatLogisticsController.class))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));

        mockMvc.perform(post("/api/wechat/notify/acc_demo")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"id\":\"evt_1\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(handler().handlerType(WechatLogisticsController.class))
                .andExpect(jsonPath("$.code").value("WECHAT_PAY_NOT_CONFIGURED"));

        // 6. Platform Ops routes -> PlatformOpsController
        mockMvc.perform(get("/api/admin/pii-encryption-status")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isForbidden())
                .andExpect(handler().handlerType(PlatformOpsController.class))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        var adminSession = runtime.identity.register("mvc_admin_user", "StrongAdminPass!123");
        runtime.support.uow.transact(tx -> {
            var u = tx.getForUpdate(UserAccount.class, adminSession.userId());
            tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), u.openId(),
                    Set.of("ADMIN"), true), u.version());
            return null;
        });
        new com.yifulu.market.cases.AuthorizationCases(runtime.support).migrateLegacyRoles();

        mockMvc.perform(get("/api/admin/pii-encryption-status")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminSession.token()))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(PlatformOpsController.class))
                .andExpect(jsonPath("$.data.activeKeyId").isNotEmpty());

        // 7. Logout invalidates token
        mockMvc.perform(post("/api/auth/logout")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(AuthController.class))
                .andExpect(jsonPath("$.data.loggedOut").value(true));

        mockMvc.perform(get("/api/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
    }

    @Test
    void preflightFilterAndGlobalExceptionHandlerEnforce413_401_400_404_And_429() throws Exception {
        // 1. Oversized non-upload body -> 413 REQUEST_TOO_LARGE + Connection: close
        byte[] oversized = ("{\"login\":\"" + "a".repeat(ApiRouter.DEFAULT_MAX_BODY_BYTES + 100)
                + "\",\"password\":\"secret\"}").getBytes(StandardCharsets.UTF_8);
        mockMvc.perform(post("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Request-Id", "req-mvc-413-001")
                .content(oversized))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(header().string(HttpHeaders.CONNECTION, "close"))
                .andExpect(header().string("X-Request-Id", "req-mvc-413-001"))
                .andExpect(jsonPath("$.code").value("REQUEST_TOO_LARGE"));

        // 2. Unauthenticated evidence.upload with large Content-Length -> 401 UNAUTHORIZED + Connection: close
        mockMvc.perform(post("/api/commands/evidence.upload")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.CONTENT_LENGTH, "1000000")
                .header("X-Request-Id", "req-mvc-401-001"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.CONNECTION, "close"))
                .andExpect(header().string("X-Request-Id", "req-mvc-401-001"))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        // 3. Duplicate query parameter -> 400 INVALID_REQUEST + Connection: close
        mockMvc.perform(get("/api/catalog?category=GENERAL&category=EQUIPMENT")
                .header("X-Request-Id", "req-mvc-400-001"))
                .andExpect(status().isBadRequest())
                .andExpect(header().string(HttpHeaders.CONNECTION, "close"))
                .andExpect(header().string("X-Request-Id", "req-mvc-400-001"))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));

        // 4. Unknown /api/* route & unsupported HTTP method -> 404 NOT_FOUND standard HttpEnvelope
        mockMvc.perform(get("/api/no-such-route").header("X-Request-Id", "req-mvc-404-001"))
                .andExpect(status().isNotFound())
                .andExpect(header().string("X-Request-Id", "req-mvc-404-001"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.message").value("NOT_FOUND"))
                .andExpect(jsonPath("$.requestId").value("req-mvc-404-001"));

        mockMvc.perform(delete("/api/categories").header("X-Request-Id", "req-mvc-405-404"))
                .andExpect(status().isNotFound())
                .andExpect(header().string("X-Request-Id", "req-mvc-405-404"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));

        // 5. Rate limiting (429 RATE_LIMITED) with trusted proxy X-Forwarded-For isolation
        runtime.identity.register("mvc_rate_limit_victim", "StrongRatePass!123");
        int lastStatus = 0;
        String lastBody = "";
        for (int i = 0; i < 25; i++) {
            var res = mockMvc.perform(post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .header("X-Forwarded-For", "198.51.100.77")
                    .content("{\"login\":\"mvc_rate_limit_victim\",\"password\":\"wrong-pass\"}"))
                    .andReturn()
                    .getResponse();
            lastStatus = res.getStatus();
            lastBody = res.getContentAsString(StandardCharsets.UTF_8);
            if (lastStatus == 429) {
                break;
            }
        }
        assertEquals(429, lastStatus, "Expected 429 RATE_LIMITED after repeated failed logins, lastBody=" + lastBody);
        assertTrue(lastBody.contains("\"code\":\"RATE_LIMITED\""), lastBody);
    }
}
