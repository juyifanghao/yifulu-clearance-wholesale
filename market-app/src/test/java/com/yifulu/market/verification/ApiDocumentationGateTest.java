package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/**
 * 随 {@code mvn verify} 自动执行的 OpenAPI 商业化文档覆盖率、目录规范与反敷衍质量门禁测试。
 */
class ApiDocumentationGateTest {

    @Test
    void publishedOpenApiMeetsFullDocumentationAndAntiSlopStandards() throws Exception {
        Path root = Path.of(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.isRegularFile(root.resolve("docs/api/openapi.json"))) {
            root = root.getParent();
        }
        assertTrue(root != null, "未能定位仓库根目录下的 docs/api/openapi.json");

        Path tempOut = Files.createTempFile("openapi-gate-check-", ".json");
        try {
            ApiSchemaExporter.main(new String[]{tempOut.toString()});
            String committed = Files.readString(root.resolve("docs/api/openapi.json"), StandardCharsets.UTF_8);
            String exported = Files.readString(tempOut, StandardCharsets.UTF_8);
            assertEquals(committed, exported,
                    "docs/api/openapi.json 与 ApiSchemaExporter 实时导出结果存在漂移，请运行 python tools/verify.py");
        } finally {
            Files.deleteIfExists(tempOut);
        }

        Process proc = new ProcessBuilder("python", root.resolve("tools/check_api_docs.py").toString())
                .directory(root.toFile())
                .redirectErrorStream(true)
                .start();
        String output = new String(proc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        int code = proc.waitFor();
        assertEquals(0, code, () -> "API 文档质量门禁失败:\n" + output);
        assertTrue(output.contains("API_DOCS_GATE_OK"), () -> "缺少门禁通过标记:\n" + output);
    }
}
