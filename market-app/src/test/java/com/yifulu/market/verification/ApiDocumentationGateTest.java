package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.NullNode;
import com.fasterxml.jackson.databind.node.TextNode;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.opentest4j.AssertionFailedError;

/**
 * 随 {@code mvn verify} 自动执行的 OpenAPI 商业化文档覆盖率、OAS 3.0.3 {@code $ref} 标准兼容性、
 * 请求示例真实反序列化及门禁负向证伪测试。
 */
class ApiDocumentationGateTest {

    private static Path findRepoRoot() {
        Path root = Path.of(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.isRegularFile(root.resolve("docs/api/openapi.json"))) {
            root = root.getParent();
        }
        assertNotNull(root, "未能定位仓库根目录下的 docs/api/openapi.json");
        return root;
    }

    @Test
    void publishedOpenApiMeetsFullDocumentationAndAntiSlopStandards() throws Exception {
        Path root = findRepoRoot();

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

    @Test
    void allDocumentedRequestExamplesDeserializeThroughProductionRecordJsonCodec() throws Exception {
        var codec = new RecordJsonCodec();
        var commandTypes = new HashMap<String, Class<?>>();
        try (var f = new CoreVerification.Fixture()) {
            f.commands.commands()
                    .forEach(spec -> commandTypes.put("POST /api/commands/" + spec.name(), spec.publishedType()));
        }
        Map<String, Class<?>> dedicatedTypes = Map.ofEntries(
                Map.entry("POST /api/auth/register", DedicatedRequests.Credentials.class),
                Map.entry("POST /api/auth/login", DedicatedRequests.Credentials.class),
                Map.entry("POST /api/auth/wechat", DedicatedRequests.WechatCode.class),
                Map.entry("POST /api/wechat/prepay", DedicatedRequests.PaymentReference.class),
                Map.entry("POST /api/wechat/query", DedicatedRequests.PaymentReference.class),
                Map.entry("POST /api/wechat/close", DedicatedRequests.PaymentReference.class),
                Map.entry("POST /api/wechat/refund", DedicatedRequests.RefundReference.class),
                Map.entry("POST /api/wechat/refund-abnormal-resolve", DedicatedRequests.AbnormalRefundResolution.class),
                Map.entry("POST /api/wechat/simulator/pay", DedicatedRequests.SimulatedPayment.class),
                Map.entry("POST /api/admin/reencrypt-pii", DedicatedRequests.ReencryptPiiRequest.class),
                Map.entry("POST /api/pickup-code/lookup", ScalarRequests.PickupLookup.class),
                Map.entry("POST /api/waybills/issue", ScalarRequests.WaybillIssue.class),
                Map.entry("POST /api/supplier-api/shipments", ScalarRequests.SupplierApiShip.class));

        int decodedCount = 0;
        for (var entry : ApiDocumentationCatalog.OPERATIONS.entrySet()) {
            var reqEx = entry.getValue().requestExample();
            if (reqEx == null) {
                continue;
            }
            Class<?> targetType = commandTypes.getOrDefault(entry.getKey(), dedicatedTypes.get(entry.getKey()));
            assertNotNull(targetType, "存在 requestExample 但未映射真实请求 DTO 类型: " + entry.getKey());
            String encoded = codec.encode(reqEx);
            Object decoded = codec.decode(encoded, targetType);
            assertNotNull(decoded, "反序列化结果为空: " + entry.getKey());
            decodedCount++;
        }
        assertTrue(decodedCount >= 25, "真实反序列化校验的请求示例数量不足: " + decodedCount);
    }

    @Test
    void publishedCommandFieldsEnforcesAllOfRefNullabilityAndEnumContracts() throws Exception {
        Path root = findRepoRoot();
        JsonNode api = new ObjectMapper().readTree(root.resolve("docs/api/openapi.json").toFile());

        JsonNode nullableRefField = api.at("/components/schemas/CommandsMerchantReview/properties/sellerType");
        assertTrue(nullableRefField.has("allOf"), "引用型属性必须使用标准 allOf 包装 $ref");
        assertTrue(nullableRefField.path("nullable").asBoolean(), "可选引用属性必须保留外层 nullable=true");
        PublishedCommandFields.verifySchemaValue(
                api, nullableRefField, NullNode.getInstance(), "CommandsMerchantReview.sellerType");
        PublishedCommandFields.verifySchemaValue(
                api, nullableRefField, TextNode.valueOf("SELF_OPERATED"), "CommandsMerchantReview.sellerType");
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, nullableRefField, TextNode.valueOf("BOGUS_SELLER_TYPE"), "CommandsMerchantReview.sellerType"));

        JsonNode requiredRefField = api.at("/components/schemas/CommandsPreview/properties/delivery");
        assertTrue(requiredRefField.has("allOf"), "必填引用型属性同样必须使用标准 allOf 包装 $ref");
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, requiredRefField, NullNode.getInstance(), "CommandsPreview.delivery"));

        JsonNode requiredEnumRefField = api.at("/components/schemas/CommandResponsesListing/properties/scene");
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, requiredEnumRefField, NullNode.getInstance(), "CommandResponsesListing.scene"));
    }

    @Test
    void negativeFalsificationProvesGatesCatchFieldTypeDriftRefSiblingsAndInvalidSchemas() throws Exception {
        Path root = findRepoRoot();
        String pythonNegativeSuite = """
                import copy, json, sys
                from pathlib import Path
                sys.path.insert(0, str(Path('tools').resolve()))
                import check_response_coverage as cov
                import check_api_docs as docs

                def expect_fail(label, fn):
                    try:
                        fn()
                    except (AssertionError, ValueError) as exc:
                        return str(exc)
                    raise RuntimeError(f"Expected gate failure for [{label}], but it passed!")

                # 1. P1-1: structural_shape MUST preserve business properties named 'title' and 'description'
                runtime_model = {
                    "title": "模型文档标题A",
                    "description": "模型文档描述A",
                    "type": "object",
                    "required": ["title", "description"],
                    "properties": {
                        "title": {"type": "string", "description": "真实商品标题"},
                        "description": {"type": "string", "description": "真实商品描述"},
                    },
                }
                doc_changed_only = copy.deepcopy(runtime_model)
                doc_changed_only["title"] = "模型文档标题B"
                doc_changed_only["description"] = "模型文档描述B"
                assert cov.structural_shape(runtime_model) == cov.structural_shape(doc_changed_only)

                drifted_title_type = copy.deepcopy(runtime_model)
                drifted_title_type["properties"]["title"]["type"] = "integer"
                assert cov.structural_shape(runtime_model) != cov.structural_shape(drifted_title_type), (
                    "structural_shape failed to detect type drift on 'title' business property!"
                )

                drifted_desc_type = copy.deepcopy(runtime_model)
                drifted_desc_type["properties"]["description"]["type"] = "array"
                assert cov.structural_shape(runtime_model) != cov.structural_shape(drifted_desc_type), (
                    "structural_shape failed to detect type drift on 'description' business property!"
                )

                # 2. P1-2: OpenAPI 3.0.3 $ref with sibling keywords MUST be rejected
                expect_fail("$ref sibling description", lambda: docs.assert_no_ref_siblings({
                    "components": {"schemas": {"Bad": {"properties": {
                        "delivery": {"$ref": "#/components/schemas/Delivery", "description": "不允许同级属性"}
                    }}}}
                }))

                # 3. P2: jsonschema validator strict boundary checks (oneOf=1, allOf, number, range, length, pattern, date-time, nullable)
                comp = {
                    "BranchA": {"type": "object", "required": ["kind"], "properties": {"kind": {"type": "string"}, "a": {"type": "integer"}}},
                    "BranchB": {"type": "object", "required": ["kind"], "properties": {"kind": {"type": "string"}, "b": {"type": "integer"}}},
                }
                one_of_schema = {"oneOf": [{"$ref": "#/components/schemas/BranchA"}, {"$ref": "#/components/schemas/BranchB"}]}
                # Ambiguous object matching BOTH BranchA and BranchB MUST fail oneOf!
                expect_fail("oneOf matches 2 branches", lambda: docs.validate_example_against_schema(
                    {"kind": "both", "a": 1, "b": 2}, one_of_schema, comp, "test.oneOfBoth"
                ))
                expect_fail("oneOf matches 0 branches", lambda: docs.validate_example_against_schema(
                    {"a": "wrong"}, one_of_schema, comp, "test.oneOfZero"
                ))

                # allOf must satisfy ALL sub-schemas
                all_of_schema = {"allOf": [{"$ref": "#/components/schemas/BranchA"}, {"required": ["a"]}]}
                docs.validate_example_against_schema({"kind": "ok", "a": 1}, all_of_schema, comp, "test.allOfOk")
                expect_fail("allOf missing second branch required", lambda: docs.validate_example_against_schema(
                    {"kind": "missing_a"}, all_of_schema, comp, "test.allOfFail"
                ))

                # number, minimum/maximum, minLength/maxLength, pattern, date-time, nullable
                rich_schema = {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["rate", "code", "at", "nonNullRef"],
                    "properties": {
                        "rate": {"type": "number", "minimum": 0.5, "maximum": 99.5},
                        "code": {"type": "string", "minLength": 3, "maxLength": 6, "pattern": "^[A-Z0-9]+$"},
                        "at": {"type": "string", "format": "date-time"},
                        "nonNullRef": {"allOf": [{"$ref": "#/components/schemas/BranchA"}]},
                        "optRef": {"allOf": [{"$ref": "#/components/schemas/BranchA"}], "nullable": True},
                    },
                }
                valid_sample = {
                    "rate": 12.5,
                    "code": "AB12",
                    "at": "2026-11-30T08:00:00Z",
                    "nonNullRef": {"kind": "x"},
                    "optRef": None,
                }
                docs.validate_example_against_schema(valid_sample, rich_schema, comp, "test.richValid")

                expect_fail("number below minimum", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "rate": 0.1}, rich_schema, comp, "test.min"
                ))
                expect_fail("boolean as number", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "rate": True}, rich_schema, comp, "test.boolNumber"
                ))
                expect_fail("string pattern violation", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "code": "ab-1"}, rich_schema, comp, "test.pattern"
                ))
                expect_fail("string minLength violation", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "code": "AB"}, rich_schema, comp, "test.minLength"
                ))
                expect_fail("invalid RFC3339 date-time", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "at": "2026-11-30 08:00:00"}, rich_schema, comp, "test.datetime"
                ))
                expect_fail("null on non-nullable allOf $ref", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "nonNullRef": None}, rich_schema, comp, "test.nonNullRef"
                ))
                expect_fail("undeclared extra property", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "extra": 1}, rich_schema, comp, "test.extra"
                ))

                # 4. Anti-slop & money unit & source-grounded error code checks
                expect_fail("slop field suffix", lambda: docs.assert_meaningful_cn("f", "orderId字段", field_name="orderId", min_len=6))
                expect_fail("money missing cents unit", lambda: docs.assert_meaningful_cn("f", "订单应付总金额整数", field_name="totalCents", min_len=6))

                api = json.loads(Path("docs/api/openapi.json").read_text(encoding="utf-8"))
                reg = json.loads(Path("docs/api/command-registry.json").read_text(encoding="utf-8"))
                src_codes = docs.collect_source_error_codes(Path("."))

                bad_code_api = copy.deepcopy(api)
                bad_code_api["paths"]["/api/commands/order.place"]["post"]["description"] += "\\n| `HALLUCINATED_ERROR_CODE` | 422 | 假错误码 | 假建议 |"
                expect_fail("ungrounded error code", lambda: docs.run_checks(bad_code_api, reg, src_codes))

                bad_status_api = copy.deepcopy(api)
                bad_status_api["paths"]["/api/commands/order.place"]["post"]["description"] += "\\n| `VERSION_CONFLICT` | 422 | 状态码写错 | 假建议 |"
                expect_fail("mismatched HTTP status", lambda: docs.run_checks(bad_status_api, reg, src_codes))

                print("NEGATIVE_FALSIFICATION_OK")
                """;

        Process proc = new ProcessBuilder("python", "-")
                .directory(root.toFile())
                .redirectErrorStream(true)
                .start();
        try (var stdin = proc.getOutputStream()) {
            stdin.write(pythonNegativeSuite.getBytes(StandardCharsets.UTF_8));
        }
        String output = new String(proc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        int exit = proc.waitFor();
        assertEquals(0, exit, () -> "门禁负向证伪测试失败:\n" + output);
        assertTrue(output.contains("NEGATIVE_FALSIFICATION_OK"), () -> "缺少负向证伪通过标记:\n" + output);
    }
}
