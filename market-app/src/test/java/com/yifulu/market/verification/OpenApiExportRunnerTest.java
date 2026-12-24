package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.yifulu.market.app.spring.MarketApplication;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.trigger.http.CommandEndpoint;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/**
 * Maven 驱动的 springdoc-openapi 实时 {@code /v3/api-docs} 扫描、114 路径契约校验与导出入口。
 *
 * <ul>
 *   <li>导出到仓库正式目录：
 *       {@code mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false -Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test}</li>
 *   <li>导出到指定目录：
 *       {@code mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false -Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true -Dmarket.export.openapi.dir=/tmp/out test}</li>
 *   <li>常规 {@code mvn test} 默认校验实时 {@code GET /v3/api-docs} 114 条路径与已提交的
 *       {@code docs/api/openapi.json}、{@code docs/api/command-registry.json} 零漂移，不修改工作区文件。</li>
 * </ul>
 */
@SpringBootTest(classes = {MarketApplication.class, OpenApiExportRunnerTest.TestConfig.class})
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "springdoc.api-docs.enabled=true",
        "springdoc.swagger-ui.enabled=false"
})
class OpenApiExportRunnerTest {

    static final String EXPORT_FLAG_PROP = "market.export.openapi";
    static final String EXPORT_DIR_PROP = "market.export.openapi.dir";

    private static final Path TEST_ROOT = initTestRoot();
    private static final ObjectMapper CANONICAL_MAPPER = JsonMapper.builder()
            .configure(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY, true)
            .configure(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true)
            .build();

    private static final Set<String> DEDICATED_API_PATHS = Set.of(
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

    private static Path initTestRoot() {
        try {
            return Files.createTempDirectory("market-openapi-export-test-");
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
        registry.add("PICKUP_SECRET", () -> "openapi-export-test-pickup-secret-0123456789abcdef");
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
    @Qualifier("requestMappingHandlerMapping")
    RequestMappingHandlerMapping handlerMapping;

    private static Path findRepoRoot() {
        Path root = Path.of(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.isRegularFile(root.resolve("docs/api/openapi.json"))) {
            root = root.getParent();
        }
        assertNotNull(root, "无法定位仓库根目录");
        return root;
    }

    @Test
    void exportOrVerifyOpenApiAndCommandRegistryViaMaven() throws Exception {
        byte[] rawBytes = mockMvc.perform(get("/v3/api-docs"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
        String rawJson = new String(rawBytes, StandardCharsets.UTF_8);
        assertFalse(rawJson.isBlank(), "/v3/api-docs 返回内容不能为空");

        JsonNode apiNode = CANONICAL_MAPPER.readTree(rawJson);
        verifyLiveOpenApiContract(apiNode);

        Map<String, Object> commandRegistry = buildCommandRegistry(apiNode);
        assertEquals(88, commandRegistry.size(), "command-registry.json 必须包含全部 88 条写命令");

        Object canonicalApiObj = CANONICAL_MAPPER.treeToValue(apiNode, Object.class);
        String exportedApi = CANONICAL_MAPPER.writeValueAsString(canonicalApiObj) + "\n";
        String exportedReg = CANONICAL_MAPPER.writeValueAsString(commandRegistry) + "\n";

        Path root = findRepoRoot();
        boolean exportEnabled = Boolean.getBoolean(EXPORT_FLAG_PROP);
        if (exportEnabled) {
            String customDir = System.getProperty(EXPORT_DIR_PROP, "").trim();
            Path targetDir = customDir.isEmpty()
                    ? root.resolve("docs/api")
                    : Path.of(customDir).toAbsolutePath();
            Files.createDirectories(targetDir);
            Path openApiPath = targetDir.resolve("openapi.json");
            Path registryPath = targetDir.resolve("command-registry.json");
            Files.writeString(openApiPath, exportedApi, StandardCharsets.UTF_8);
            Files.writeString(registryPath, exportedReg, StandardCharsets.UTF_8);
            assertTrue(Files.isRegularFile(openApiPath), "导出缺少 openapi.json: " + openApiPath);
            assertTrue(Files.isRegularFile(registryPath), "导出缺少 command-registry.json: " + registryPath);
            return;
        }

        String committedApi = Files.readString(root.resolve("docs/api/openapi.json"), StandardCharsets.UTF_8);
        String committedReg = Files.readString(root.resolve("docs/api/command-registry.json"), StandardCharsets.UTF_8);
        assertEquals(
                committedApi,
                exportedApi,
                "docs/api/openapi.json 与 springdoc /v3/api-docs 实时导出存在漂移，请运行 "
                        + "mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false "
                        + "-Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test");
        assertEquals(
                committedReg,
                exportedReg,
                "docs/api/command-registry.json 与 springdoc /v3/api-docs 实时导出存在漂移，请运行 "
                        + "mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false "
                        + "-Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test");
    }

    private void verifyLiveOpenApiContract(JsonNode apiNode) {
        assertEquals("3.0.3", apiNode.path("openapi").asText(), "OpenAPI 规范版本必须为 3.0.3");

        JsonNode securitySchemes = apiNode.path("components").path("securitySchemes");
        assertTrue(securitySchemes.has("bearerAuth"), "缺少 bearerAuth 安全方案");
        assertTrue(securitySchemes.has("supplierIdHeader"), "缺少 supplierIdHeader 安全方案");
        assertTrue(securitySchemes.has("supplierApiKey"), "缺少 supplierApiKey 安全方案");

        JsonNode schemas = apiNode.path("components").path("schemas");
        assertTrue(schemas.isObject() && schemas.size() > 0, "components.schemas 不能为空");
        assertFalse(schemas.has("Actor"), "内部鉴权对象 Actor 不得泄露至 OpenAPI components.schemas");

        JsonNode pathsNode = apiNode.path("paths");
        assertTrue(pathsNode.isObject(), "OpenAPI paths 必须是对象");

        Set<String> actualPaths = new LinkedHashSet<>();
        pathsNode.fieldNames().forEachRemaining(actualPaths::add);

        Set<String> expectedCommandPaths = new LinkedHashSet<>();
        for (var cmd : CommandEndpointMetadata.allCommands()) {
            assertTrue(CommandId.findByHttpName(cmd.name()).isPresent(),
                    "命令端点必须在 CommandId 注册: " + cmd.name());
            expectedCommandPaths.add("/api/commands/" + cmd.name());
        }
        assertEquals(88, expectedCommandPaths.size(), "11 个原生命令控制器必须注册 88 条写命令");
        assertEquals(50, DEDICATED_API_PATHS.size(), "专用路由基线必须为 50 条");

        Set<String> expectedAllPaths = new LinkedHashSet<>(expectedCommandPaths);
        expectedAllPaths.addAll(DEDICATED_API_PATHS);
        assertEquals(138, expectedAllPaths.size(), "总路径基线必须为 138 条");
        assertEquals(expectedAllPaths, actualPaths, "/v3/api-docs 扫描路径必须与 88 命令 + 50 专用 = 138 条路径完全一致");

        Set<String> commandEndpointPaths = resolveCommandEndpointPaths();
        assertEquals(91, commandEndpointPaths.size(), "必须识别全部 91 条 @CommandEndpoint 端点");
        assertTrue(commandEndpointPaths.containsAll(expectedCommandPaths),
                "Spring MVC RequestMappingHandlerMapping 必须覆盖全部 88 条 /api/commands/* 端点");

        Iterator<Map.Entry<String, JsonNode>> pathIt = pathsNode.fields();
        while (pathIt.hasNext()) {
            Map.Entry<String, JsonNode> pathEntry = pathIt.next();
            String path = pathEntry.getKey();
            Iterator<Map.Entry<String, JsonNode>> opIt = pathEntry.getValue().fields();
            while (opIt.hasNext()) {
                Map.Entry<String, JsonNode> opEntry = opIt.next();
                String method = opEntry.getKey();
                JsonNode op = opEntry.getValue();

                JsonNode params = op.path("parameters");
                if (params.isArray()) {
                    for (JsonNode param : params) {
                        String paramName = param.path("name").asText("");
                        String ref = param.path("schema").path("$ref").asText("");
                        assertFalse("actor".equalsIgnoreCase(paramName) || ref.endsWith("/Actor"),
                                "端点 " + method + " " + path + " 泄露了未忽略的 Actor 参数: " + param);
                    }
                }

                if (path.startsWith("/api/commands/") && "post".equalsIgnoreCase(method)) {
                    String reqRef = op.path("requestBody")
                            .path("content")
                            .path("application/json")
                            .path("schema")
                            .path("$ref")
                            .asText("");
                    assertTrue(reqRef.startsWith("#/components/schemas/"),
                            "命令端点缺少强类型请求体 Schema 引用: " + path);
                    String schemaName = reqRef.substring("#/components/schemas/".length());
                    assertTrue(schemas.has(schemaName), "命令请求体引用了不存在的 Schema: " + schemaName);
                }

                if (commandEndpointPaths.contains(path)) {
                    JsonNode okProps = op.path("responses")
                            .path("200")
                            .path("content")
                            .path("application/json")
                            .path("schema")
                            .path("properties");
                    assertTrue(okProps.has("requestId"), "@CommandEndpoint 200 信封缺少 requestId: " + path);
                    assertTrue(okProps.has("txOutcome"), "@CommandEndpoint 200 信封缺少 txOutcome: " + path);
                    assertTrue(okProps.has("replayed"), "@CommandEndpoint 200 信封缺少 replayed: " + path);
                    assertTrue(okProps.has("data"), "@CommandEndpoint 200 信封缺少 data: " + path);
                }
            }
        }
    }

    private Set<String> resolveCommandEndpointPaths() {
        Set<String> result = new LinkedHashSet<>();
        for (Map.Entry<RequestMappingInfo, HandlerMethod> entry : handlerMapping.getHandlerMethods().entrySet()) {
            if (entry.getValue().hasMethodAnnotation(CommandEndpoint.class)) {
                result.addAll(entry.getKey().getPatternValues());
            }
        }
        return result;
    }

    private Map<String, Object> buildCommandRegistry(JsonNode apiNode) {
        Map<String, String> javaTypeByCommand = new TreeMap<>();
        for (Map.Entry<RequestMappingInfo, HandlerMethod> entry : handlerMapping.getHandlerMethods().entrySet()) {
            for (String pattern : entry.getKey().getPatternValues()) {
                if (!pattern.startsWith("/api/commands/")) {
                    continue;
                }
                String cmdName = pattern.substring("/api/commands/".length());
                for (var param : entry.getValue().getMethodParameters()) {
                    if (param.hasParameterAnnotation(RequestBody.class)) {
                        javaTypeByCommand.put(cmdName, param.getParameterType().getName());
                        break;
                    }
                }
            }
        }

        Map<String, Object> registry = new TreeMap<>();
        JsonNode pathsNode = apiNode.path("paths");
        pathsNode.fieldNames().forEachRemaining(path -> {
            if (!path.startsWith("/api/commands/")) {
                return;
            }
            String cmdName = path.substring("/api/commands/".length());
            String ref = pathsNode.path(path)
                    .path("post")
                    .path("requestBody")
                    .path("content")
                    .path("application/json")
                    .path("schema")
                    .path("$ref")
                    .asText("");
            var item = new LinkedHashMap<String, Object>();
            item.put("javaType", javaTypeByCommand.getOrDefault(cmdName, ""));
            item.put("schema", Map.of("$ref", ref));
            registry.put(cmdName, item);
        });
        return registry;
    }
}
