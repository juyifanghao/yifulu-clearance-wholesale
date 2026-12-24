package com.yifulu.market.app.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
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
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.trigger.http.AfterSalesCommandController;
import com.yifulu.market.verification.CommandEndpointMetadata;
import com.yifulu.market.trigger.http.AuthController;
import com.yifulu.market.trigger.http.BulkCatalogImportController;
import com.yifulu.market.trigger.http.BuyerFrequentItemsController;
import com.yifulu.market.trigger.http.BuyerPreferenceController;
import com.yifulu.market.trigger.http.CommandEndpoint;
import com.yifulu.market.trigger.http.CommerceCommandController;
import com.yifulu.market.trigger.http.FulfillmentCommandController;
import com.yifulu.market.trigger.http.GovernanceCommandController;
import com.yifulu.market.trigger.http.InvoiceCommandController;
import com.yifulu.market.trigger.http.ListingCommandController;
import com.yifulu.market.trigger.http.MerchantCommandController;
import com.yifulu.market.trigger.http.OrderDocumentController;
import com.yifulu.market.trigger.http.PaymentCommandController;
import com.yifulu.market.trigger.http.PlatformOpsController;
import com.yifulu.market.trigger.http.PublicCatalogController;
import com.yifulu.market.trigger.http.QueryResourceController;
import com.yifulu.market.trigger.http.StrictRecordJsonHttpMessageConverter;
import com.yifulu.market.trigger.http.SupplierCommandController;
import com.yifulu.market.trigger.http.WechatLogisticsController;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.Map;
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
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerAdapter;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/**
 * 原生 Spring MVC 14 个领域 {@code @RestController}（114 条显式强类型端点）与预检过滤链 MockMvc 验证：
 * 证明不存在 {@code /api/**} 兜底映射与 {@code /api/commands/{commandName}} 通配壳，
 * 全部 77 条写命令与 37 条专用路由由 14 个强类型控制器直接分发，
 * 且完整保持 JSON 信封、严格 JSON 边界错误码、双类型命令错误序、幂等回放、二进制/CSV/204 透传与零字节预检契约。
 */
@SpringBootTest(classes = {MarketApplication.class, MarketSpringMvcControllersTest.TestConfig.class})
@AutoConfigureMockMvc
class MarketSpringMvcControllersTest {
    private static final Path TEST_ROOT = initTestRoot();
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String PNG_1X1_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=";

    private static final Set<String> DEDICATED_API_PATTERNS = Set.of(
            "/api/health",
            "/api/categories",
            "/api/catalog",
            "/api/catalog/{listingId}",
            "/api/portal/home",
            "/api/shops/{merchantId}",
            "/api/shops/{merchantId}/logo",
            "/api/media/{listingId}/{evidenceId}",
            "/api/auth/register",
            "/api/auth/login",
            "/api/auth/wechat",
            "/api/auth/wechat-phone",
            "/api/auth/logout",
            "/api/auth/change-password",
            "/api/auth/bind-credentials",
            "/api/auth/admin/reset-password",
            "/api/me",
            "/api/dashboard",
            "/api/cart",
            "/api/frequent-items",
            "/api/buyer/addresses",
            "/api/buyer/favorites",
            "/api/buyer/checkout-context",
            "/api/buyer/approval-sheet",
            "/api/command-receipts",
            "/api/query",
            "/api/reports/supplier-reconciliation",
            "/api/resources/{view}/{id}",
            "/api/orders/{orderId}/aftersales-pools",
            "/api/orders/{orderId}/document",
            "/api/order-media/{orderId}/{evidenceId}",
            "/api/evidence/upload",
            "/api/evidence/{id}",
            "/api/wechat/notify/{accountKey}",
            "/api/wechat/simulator/pay",
            "/api/wechat/prepay",
            "/api/wechat/native-prepay",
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
            "/api/admin/reencrypt-pii");

    private static final Set<Class<?>> EXPECTED_17_CONTROLLERS = Set.of(
            AuthController.class,
            BuyerFrequentItemsController.class,
            BuyerPreferenceController.class,
            PublicCatalogController.class,
            QueryResourceController.class,
            OrderDocumentController.class,
            WechatLogisticsController.class,
            PlatformOpsController.class,
            MerchantCommandController.class,
            SupplierCommandController.class,
            ListingCommandController.class,
            BulkCatalogImportController.class,
            CommerceCommandController.class,
            PaymentCommandController.class,
            FulfillmentCommandController.class,
            AfterSalesCommandController.class,
            GovernanceCommandController.class,
            InvoiceCommandController.class);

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
        registry.add("BANK_TRANSFER_ENABLED", () -> "false");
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
    CaseRuntime caseRuntime;

    @Autowired
    ActorAuthorization actorAuthorization;

    @Autowired
    EventJournal eventJournal;

    @Autowired
    CommandKernel commandKernel;

    @Autowired
    CatalogUnitOfWork uow;

    @Autowired
    IdentityCases identityCases;

    @Autowired
    AuthorizationCases authorizationCases;

    @Autowired
    SupplierCases supplierCases;

    @Autowired
    org.springframework.context.ApplicationContext appContext;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    RequestMappingHandlerMapping handlerMapping;

    @Autowired
    RequestMappingHandlerAdapter handlerAdapter;

    @Test
    void handlerMappingRegistersAll114ExplicitEndpointsAcross14ControllersWithZeroWildcardAndCorrectMvcConfig() {
        // 1. 验证 MarketWebMvcConfig 将 StrictRecordJsonHttpMessageConverter 注册在转换器首位且无重复
        var converters = handlerAdapter.getMessageConverters();
        assertFalse(converters.isEmpty());
        assertInstanceOf(StrictRecordJsonHttpMessageConverter.class, converters.get(0),
                "StrictRecordJsonHttpMessageConverter must be first in messageConverters");
        long strictConverterCount = converters.stream()
                .filter(StrictRecordJsonHttpMessageConverter.class::isInstance)
                .count();
        assertEquals(1, strictConverterCount, "StrictRecordJsonHttpMessageConverter must not be duplicated");
        assertTrue(handlerAdapter.getCustomArgumentResolvers() != null
                && handlerAdapter.getCustomArgumentResolvers().stream()
                        .anyMatch(AuthenticatedActorResolver.class::isInstance),
                "AuthenticatedActorResolver must be registered in MVC argument resolvers");

        // 2. 验证 114 条显式 /api/* 路由（37 专用 + 77 写命令）与零通配
        Map<RequestMappingInfo, HandlerMethod> mappings = handlerMapping.getHandlerMethods();
        Set<String> allApiPatterns = mappings.keySet().stream()
                .flatMap(info -> info.getPatternValues().stream())
                .filter(p -> p.equals("/api") || p.startsWith("/api/"))
                .collect(Collectors.toCollection(LinkedHashSet::new));

        assertFalse(allApiPatterns.contains("/api/**"),
                "Legacy /api/** catch-all mapping must not exist in Spring MVC");
        assertFalse(allApiPatterns.contains("/api/commands/{commandName}"),
                "Legacy wildcard /api/commands/{commandName} mapping must not exist in Spring MVC");

        Set<String> expectedCommandPatterns = CommandEndpointMetadata.allCommands().stream()
                .peek(spec -> assertTrue(CommandId.findByHttpName(spec.name()).isPresent(),
                        "Command endpoint must be registered in CommandId: " + spec.name()))
                .map(spec -> "/api/commands/" + spec.name())
                .collect(Collectors.toSet());
        assertEquals(88, expectedCommandPatterns.size(),
                "Native command controllers must contain exactly 88 commands");
        assertEquals(50, DEDICATED_API_PATTERNS.size(), "Dedicated routes must be exactly 50");
        assertFalse(appContext.containsBean("apiRouter"), "Legacy ApiRouter bean must not exist");
        assertFalse(appContext.containsBean("commandCatalog"), "Legacy CommandCatalog bean must not exist");
        assertFalse(appContext.containsBean("runtime"), "Legacy RuntimeWiring bean must not exist");

        Set<String> expectedAll128 = new LinkedHashSet<>(DEDICATED_API_PATTERNS);
        expectedAll128.addAll(expectedCommandPatterns);
        assertEquals(138, expectedAll128.size(), "Total expected explicit /api/* endpoints must be 138");
        assertEquals(expectedAll128, allApiPatterns,
                "Registered Spring MVC /api/* patterns must exactly match the 138 explicit endpoints");

        // 3. 验证 18 个领域控制器全部注册且全部 91 条写命令端点标注 @CommandEndpoint
        Set<Class<?>> apiControllerClasses = mappings.entrySet().stream()
                .filter(e -> e.getKey().getPatternValues().stream()
                        .anyMatch(p -> p.equals("/api") || p.startsWith("/api/")))
                .map(e -> e.getValue().getBeanType())
                .collect(Collectors.toSet());
        assertEquals(EXPECTED_17_CONTROLLERS, apiControllerClasses,
                "Exactly the 18 native domain @RestController classes must own /api/* routes");

        Set<String> commandAnnotatedPatterns = new LinkedHashSet<>();
        for (var entry : mappings.entrySet()) {
            HandlerMethod hm = entry.getValue();
            for (String pattern : entry.getKey().getPatternValues()) {
                if (pattern.startsWith("/api/commands/")
                        || "/api/evidence/upload".equals(pattern)
                        || "/api/wechat/refund-abnormal-resolve".equals(pattern)
                        || "/api/waybills/issue".equals(pattern)) {
                    assertTrue(hm.hasMethodAnnotation(CommandEndpoint.class),
                            "Command write endpoint must be annotated with @CommandEndpoint: " + pattern);
                    commandAnnotatedPatterns.add(pattern);
                }
            }
        }
        assertEquals(91, commandAnnotatedPatterns.size(),
                "All 91 command write endpoints (88 /api/commands/* + 3 dedicated) must carry @CommandEndpoint");
    }

    @Test
    void nativeSpringMvcRoutesPublicAuthCommandsQueriesResourcesAdminAndWechatEndToEnd() throws Exception {
        // 1. Public catalog & health routes -> PublicCatalogController (含 bankPayee 禁用时物理缺席校验)
        var healthRes = mockMvc.perform(get("/api/health").header("X-Request-Id", "req-mvc-health-1"))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(PublicCatalogController.class))
                .andExpect(header().string("X-Request-Id", "req-mvc-health-1"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.requestId").value("req-mvc-health-1"))
                .andExpect(jsonPath("$.data.status").value("UP"))
                .andExpect(jsonPath("$.data.bankTransfer").value(false))
                .andExpect(jsonPath("$.data.bankPayee").doesNotExist())
                .andReturn();
        assertFalse(healthRes.getResponse().getContentAsString(StandardCharsets.UTF_8).contains("\"bankPayee\""),
                "bankPayee must be physically absent when BANK_TRANSFER_ENABLED=false");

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

        mockMvc.perform(get("/api/cart").header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(jsonPath("$.data.ownerId").value(buyerUserId))
                .andExpect(jsonPath("$.data.items").isArray());

        mockMvc.perform(get("/api/query")
                .queryParam("view", "orders")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(jsonPath("$.data.items").isArray());

        // 4. Command execution + idempotency replay + resource/binary read -> GovernanceCommandController & QueryResourceController
        String uploadBody = "{\"mediaType\":\"image/png\",\"base64\":\"" + PNG_1X1_BASE64
                + "\",\"purpose\":\"AFTERSALES\"}";
        var uploadResult = mockMvc.perform(post("/api/commands/evidence.upload")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .header("Idempotency-Key", "idem-mvc-evidence-01")
                .header("X-Request-Id", "req-mvc-cmd-001")
                .content(uploadBody))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(GovernanceCommandController.class))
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
                .andExpect(handler().handlerType(GovernanceCommandController.class))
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

        // 未知命令不再匹配任何通配 Controller，由 GlobalApiExceptionHandler 输出 404 + txOutcome=UNKNOWN
        mockMvc.perform(post("/api/commands/no.such.command")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .content("{}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.txOutcome").value("UNKNOWN"));

        // 5. Strict JSON 边界错误码 + 双类型命令错误序保真 + 控制器前反序列化均确定性返回 txOutcome=REJECTED
        mockMvc.perform(post("/api/commands/order.cancel")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .header("Idempotency-Key", "idem-strict-unknown-1")
                .content("{\"orderId\":\"ord_1\",\"unexpectedField\":true}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(handler().handlerType(PaymentCommandController.class))
                .andExpect(jsonPath("$.code").value("UNKNOWN_FIELD_unexpectedField"))
                .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

        mockMvc.perform(post("/api/commands/order.cancel")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .header("Idempotency-Key", "idem-strict-dup-1")
                .content("{\"orderId\":\"a\",\"orderId\":\"b\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(handler().handlerType(PaymentCommandController.class))
                .andExpect(jsonPath("$.code").value("DUPLICATE_JSON_FIELD"))
                .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

        mockMvc.perform(post("/api/commands/inventory.adjust")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .header("Idempotency-Key", "idem-strict-int-1")
                .content("{\"stockId\":\"st_1\",\"expectedVersion\":1,\"delta\":1.5,\"reason\":\"盘点\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(handler().handlerType(ListingCommandController.class))
                .andExpect(jsonPath("$.code").value("JSON_INTEGER_REQUIRED"))
                .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

        mockMvc.perform(post("/api/commands/order.cancel")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .content(""))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("INVALID_JSON"))
                .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

        // 双类型命令 clearance.create 错误序保真：nested Disclosure null 字段优先报 INVALID_RECORD_Disclosure
        String badDualClearance = """
                {"merchantId":"mer_1","title":"清仓","category":"GENERAL","saleMode":"LOT",
                "assets":[],"priceCents":100,"negotiable":false,
                "disclosure":{"condition":null,"defects":"","manufactureYear":2025,"publicLocation":"杭州",
                "images":[],"handoverTerms":"自提","afterSalesTerms":"无","policyVersion":"v1",
                "ownershipDeclaration":"自有"},
                "deliveryMethods":["BAD_METHOD"],"deliveryFeeCents":0,"expiresAt":"2026-12-31T00:00:00Z",
                "fulfillmentMode":"COMPANY_WAREHOUSE","supplierId":"","supplierSkuCode":"","supplierCostCents":null}
                """;
        mockMvc.perform(post("/api/commands/clearance.create")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken)
                .header("Idempotency-Key", "idem-dual-order-1")
                .content(badDualClearance))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(handler().handlerType(ListingCommandController.class))
                .andExpect(jsonPath("$.code").value("INVALID_RECORD_Disclosure"))
                .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

        // 6. WeChat & Logistics routes -> WechatLogisticsController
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

        // 7. Platform Ops & Admin routes -> PlatformOpsController & QueryResourceController (含 CSV 透传与 batchLimit 冲突)
        mockMvc.perform(get("/api/admin/pii-encryption-status")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + buyerToken))
                .andExpect(status().isForbidden())
                .andExpect(handler().handlerType(PlatformOpsController.class))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        var adminSession = identityCases.register("mvc_admin_user", "StrongAdminPass!123");
        uow.transact(tx -> {
            var u = tx.getForUpdate(UserAccount.class, adminSession.userId());
            tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), u.openId(),
                    Set.of("ADMIN"), true), u.version());
            authorizationCases.replacePresetRoles(tx, u.id(), "PLATFORM", "", Set.of("ADMIN"));
            return null;
        });

        mockMvc.perform(get("/api/admin/pii-encryption-status")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminSession.token()))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(PlatformOpsController.class))
                .andExpect(jsonPath("$.data.activeKeyId").isNotEmpty());

        mockMvc.perform(post("/api/admin/reencrypt-pii")
                .queryParam("batchLimit", "10")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminSession.token())
                .content("{\"batchLimit\":20}"))
                .andExpect(status().isBadRequest())
                .andExpect(handler().handlerType(PlatformOpsController.class))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));

        mockMvc.perform(post("/api/admin/reencrypt-pii")
                .queryParam("batchLimit", "10")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminSession.token()))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(PlatformOpsController.class))
                .andExpect(jsonPath("$.data.batchLimit").value(10));

        // 管理员对账报表 JSON 与 CSV 透传
        mockMvc.perform(get("/api/reports/supplier-reconciliation")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminSession.token()))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(jsonPath("$.data.rows").isArray());

        mockMvc.perform(get("/api/reports/supplier-reconciliation")
                .queryParam("format", "csv")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminSession.token()))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(content().contentType("text/csv;charset=UTF-8"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"supplier-reconciliation.csv\""));

        // 管理员看板（按权限精确输出，无越权 null 字段）
        mockMvc.perform(get("/api/dashboard")
                .queryParam("scope", "platform")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminSession.token()))
                .andExpect(status().isOk())
                .andExpect(handler().handlerType(QueryResourceController.class))
                .andExpect(jsonPath("$.data.scope").value("platform"))
                .andExpect(jsonPath("$.data.publishedListings").doesNotExist());

        // 已物理删除的 3 条历史库存墓碑端点返回 404 NOT_FOUND + txOutcome=UNKNOWN
        for (String removedCommand : Set.of(
                "inventory.recordLegacyStocktake",
                "inventory.verifyLegacyFulfillment",
                "inventory.verifyLegacyRestockUnit")) {
            mockMvc.perform(post("/api/commands/" + removedCommand)
                    .contentType(MediaType.APPLICATION_JSON)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + adminSession.token())
                    .header("Idempotency-Key", "idem-removed-" + removedCommand)
                    .content("{}"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                    .andExpect(jsonPath("$.txOutcome").value("UNKNOWN"));
        }

        // 8. Logout invalidates token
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
        byte[] oversized = ("{\"login\":\"" + "a".repeat(HttpStatusMapper.DEFAULT_MAX_BODY_BYTES + 100)
                + "\",\"password\":\"secret\"}").getBytes(StandardCharsets.UTF_8);
        mockMvc.perform(post("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .header("X-Request-Id", "req-mvc-413-001")
                .content(oversized))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(header().string(HttpHeaders.CONNECTION, "close"))
                .andExpect(header().string("X-Request-Id", "req-mvc-413-001"))
                .andExpect(jsonPath("$.code").value("REQUEST_TOO_LARGE"));

        // 2. Unauthenticated evidence.upload with large Content-Length -> 401 UNAUTHORIZED + Connection: close + txOutcome
        mockMvc.perform(post("/api/commands/evidence.upload")
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.CONTENT_LENGTH, "1000000")
                .header("X-Request-Id", "req-mvc-401-001"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.CONNECTION, "close"))
                .andExpect(header().string("X-Request-Id", "req-mvc-401-001"))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andExpect(jsonPath("$.txOutcome").value("REJECTED"));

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
        identityCases.register("mvc_rate_limit_victim", "StrongRatePass!123");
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

    @Test
    void wechatNotifyPassesVerbatimRawBodyAndReturns204NoContentWithoutEnvelope() throws Exception {
        var capturedRawBody = new java.util.concurrent.atomic.AtomicReference<String>();
        var capturedAccountKey = new java.util.concurrent.atomic.AtomicReference<String>();
        var capturedSignature = new java.util.concurrent.atomic.AtomicReference<String>();
        com.yifulu.market.domain.payment.adapter.port.WechatPayPort stubPort = new com.yifulu.market.domain.payment.adapter.port.WechatPayPort() {
            @Override
            public boolean configured(String merchantId, String payeeRef) {
                return true;
            }

            @Override
            public Prepay prepay(PayRequest request) {
                throw new UnsupportedOperationException();
            }

            @Override
            public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                throw new UnsupportedOperationException();
            }

            @Override
            public void close(String merchantId, String payeeRef, String outTradeNo) {
                throw new UnsupportedOperationException();
            }

            @Override
            public RefundFact refund(RefundRequest request) {
                throw new UnsupportedOperationException();
            }

            @Override
            public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
                throw new UnsupportedOperationException();
            }

            @Override
            public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
                capturedAccountKey.set(accountKey);
                capturedSignature.set(headers.get("wechatpay-signature"));
                capturedRawBody.set(rawBody);
                return new Notification("evt_204", "OTHER", null, null);
            }
        };

        var wechatCases = new com.yifulu.market.cases.payment.WechatPaymentCases(
                commandKernel,
                actorAuthorization,
                eventJournal,
                caseRuntime,
                new com.yifulu.market.cases.payment.PaymentCases(
                        commandKernel,
                        actorAuthorization,
                        eventJournal,
                        caseRuntime,
                        stubPort,
                        com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository::new),
                new com.yifulu.market.cases.aftersales.AfterSalesCases(
                        commandKernel,
                        actorAuthorization,
                        eventJournal,
                        caseRuntime,
                        com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository::new),
                stubPort);
        var controller = new WechatLogisticsController(
                actorAuthorization,
                caseRuntime,
                identityCases,
                new com.yifulu.market.cases.fulfillment.FulfillmentCases(
                        commandKernel,
                        actorAuthorization,
                        eventJournal,
                        caseRuntime,
                        com.yifulu.market.infrastructure.adapter.repository.TransactionalShipmentRecordingRepository::new),
                supplierCases,
                new com.yifulu.market.trigger.ApiRateLimiters(caseRuntime.clock()),
                java.util.Optional.of(wechatCases),
                java.util.Optional.empty());
        MockMvc standalone = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(controller)
                .setMessageConverters(
                        new StrictRecordJsonHttpMessageConverter(caseRuntime.codec()),
                        new org.springframework.http.converter.StringHttpMessageConverter(StandardCharsets.UTF_8))
                .setControllerAdvice(
                        new CommandOutcomeResponseBodyAdvice(),
                        new com.yifulu.market.trigger.http.GlobalApiExceptionHandler(caseRuntime))
                .build();

        String rawVerbatim = "{  \"id\" : \"evt_raw_sig_1\" ,\n \"resource\" : { \"ciphertext\" : \"abc==\" } }";
        var res = standalone.perform(post("/api/wechat/notify/mch_live_1")
                .contentType(MediaType.APPLICATION_JSON)
                .header("Wechatpay-Signature", "sig-verify-001")
                .content(rawVerbatim))
                .andExpect(status().isNoContent())
                .andReturn();

        assertEquals("", res.getResponse().getContentAsString(StandardCharsets.UTF_8),
                "204 No Content response must NOT be wrapped into JSON envelope");
        assertEquals("mch_live_1", capturedAccountKey.get());
        assertEquals("sig-verify-001", capturedSignature.get());
        assertEquals(rawVerbatim, capturedRawBody.get(),
                "WeChat notify raw body must arrive verbatim for signature verification");
    }

    @Test
    void springdocApiDocsAndSwaggerUiAreDisabledByDefault() throws Exception {
        mockMvc.perform(get("/v3/api-docs"))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/swagger-ui/index.html"))
                .andExpect(status().isNotFound());
    }
}
