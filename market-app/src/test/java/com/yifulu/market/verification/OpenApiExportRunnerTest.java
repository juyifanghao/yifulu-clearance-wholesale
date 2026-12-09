package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/**
 * Maven 驱动的 OpenAPI 3.0.3 与命令注册表导出入口（解耦裸 javac 的 {@code tools/verify.py}）。
 *
 * <ul>
 *   <li>导出到仓库正式目录：
 *       {@code mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false -Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test}</li>
 *   <li>导出到指定目录：
 *       {@code mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false -Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true -Dmarket.export.openapi.dir=/tmp/out test}</li>
 *   <li>常规 {@code mvn test} 默认导出到临时目录并校验与已提交的 {@code docs/api/openapi.json}、
 *       {@code docs/api/command-registry.json} 零漂移，不修改工作区文件。</li>
 * </ul>
 */
class OpenApiExportRunnerTest {

    static final String EXPORT_FLAG_PROP = "market.export.openapi";
    static final String EXPORT_DIR_PROP = "market.export.openapi.dir";

    private static Path findRepoRoot() {
        Path root = Path.of(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.isRegularFile(root.resolve("docs/api/openapi.json"))) {
            root = root.getParent();
        }
        assertNotNull(root, "无法定位仓库根目录");
        return root;
    }

    private static void deleteRecursively(Path dir) throws IOException {
        if (dir == null || !Files.exists(dir)) {
            return;
        }
        try (var stream = Files.walk(dir)) {
            for (Path path : stream.sorted((a, b) -> b.compareTo(a)).toList()) {
                Files.deleteIfExists(path);
            }
        }
    }

    @Test
    void exportOrVerifyOpenApiAndCommandRegistryViaMaven() throws Exception {
        Path root = findRepoRoot();
        ObjectMapper mapper = new ObjectMapper();
        boolean exportEnabled = Boolean.getBoolean(EXPORT_FLAG_PROP);

        if (exportEnabled) {
            String customDir = System.getProperty(EXPORT_DIR_PROP, "").trim();
            Path targetDir = customDir.isEmpty()
                    ? root.resolve("docs/api")
                    : Path.of(customDir).toAbsolutePath();
            Files.createDirectories(targetDir);
            Path openApiPath = targetDir.resolve("openapi.json");
            Path registryPath = targetDir.resolve("command-registry.json");

            ApiSchemaExporter.main(new String[]{openApiPath.toString()});

            assertTrue(Files.isRegularFile(openApiPath), "导出缺少 openapi.json: " + openApiPath);
            assertTrue(Files.isRegularFile(registryPath), "导出缺少 command-registry.json: " + registryPath);
            JsonNode api = mapper.readTree(openApiPath.toFile());
            JsonNode reg = mapper.readTree(registryPath.toFile());
            assertEquals("3.0.3", api.path("openapi").asText());
            assertTrue(api.path("paths").size() > 0, "导出的 OpenAPI paths 为空");
            assertTrue(reg.size() > 0, "导出的 command-registry.json 为空");
            return;
        }

        Path tempDir = Files.createTempDirectory("maven-openapi-export-");
        try {
            Path tempOpenApi = tempDir.resolve("openapi.json");
            Path tempRegistry = tempDir.resolve("command-registry.json");

            ApiSchemaExporter.main(new String[]{tempOpenApi.toString()});

            assertTrue(Files.isRegularFile(tempOpenApi), "Maven 导出未生成 openapi.json");
            assertTrue(Files.isRegularFile(tempRegistry), "Maven 导出未生成 command-registry.json");

            String exportedApi = Files.readString(tempOpenApi, StandardCharsets.UTF_8);
            String exportedReg = Files.readString(tempRegistry, StandardCharsets.UTF_8);
            assertFalse(exportedApi.isBlank(), "导出的 openapi.json 内容为空");
            assertFalse(exportedReg.isBlank(), "导出的 command-registry.json 内容为空");

            JsonNode apiNode = mapper.readTree(exportedApi);
            JsonNode regNode = mapper.readTree(exportedReg);
            assertEquals("3.0.3", apiNode.path("openapi").asText());
            assertTrue(regNode.size() > 0, "command-registry.json 不能为空");

            String committedApi = Files.readString(root.resolve("docs/api/openapi.json"), StandardCharsets.UTF_8);
            String committedReg = Files.readString(
                    root.resolve("docs/api/command-registry.json"), StandardCharsets.UTF_8);
            assertEquals(
                    committedApi,
                    exportedApi,
                    "docs/api/openapi.json 与 Maven ApiSchemaExporter 导出存在漂移，请运行 "
                            + "mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false "
                            + "-Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test");
            assertEquals(
                    committedReg,
                    exportedReg,
                    "docs/api/command-registry.json 与 Maven ApiSchemaExporter 导出存在漂移，请运行 "
                            + "mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false "
                            + "-Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test");
        } finally {
            deleteRecursively(tempDir);
        }
    }
}
