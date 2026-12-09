package com.yifulu.market.verification;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.NullNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.node.TextNode;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.trigger.ApiRouter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.opentest4j.AssertionFailedError;

/**
 * API 契约与文档质量门禁集成测试：
 * 1. OpenAPI 3.0.3 标准语义（非空 $ref -> allOf，可空 $ref -> anyOf + OAS 3.0.3 null 分支，零 $ref 同级键）
 * 2. 独立第三方 OAS30Validator + jsonschema 实例正反向校验（覆盖可空枚举、可空对象、非空引用）
 * 3. 真实错误码提取（拒绝普通大写状态常量）、接口级错误码可达归属与生产 ApiRouter.httpStatus 映射一致性
 */
class ApiDocumentationGateTest {

    private static Path findRepoRoot() {
        Path root = Path.of(System.getProperty("user.dir")).toAbsolutePath();
        while (root != null && !Files.isRegularFile(root.resolve("docs/api/openapi.json"))) {
            root = root.getParent();
        }
        assertNotNull(root, "无法定位仓库根目录");
        return root;
    }

    private static String pythonExecutable() {
        String env = System.getenv("PYTHON_EXECUTABLE");
        return (env != null && !env.isBlank()) ? env : "python";
    }

    @Test
    void publishedOpenApiMeetsFullDocumentationAndAntiSlopStandards() throws Exception {
        Path root = findRepoRoot();

        Path tempDir = Files.createTempDirectory("openapi-gate-check-");
        try {
            Path tempOut = tempDir.resolve("openapi.json");
            ApiSchemaExporter.main(new String[]{tempOut.toString()});
            String committed = Files.readString(root.resolve("docs/api/openapi.json"), StandardCharsets.UTF_8);
            String exported = Files.readString(tempOut, StandardCharsets.UTF_8);
            assertEquals(committed, exported,
                    "docs/api/openapi.json 与 ApiSchemaExporter 实时导出结果存在漂移，请运行 "
                            + "mvn -B -ntp -pl market-app -am -Dsurefire.failIfNoSpecifiedTests=false "
                            + "-Dtest=OpenApiExportRunnerTest -Dmarket.export.openapi=true test");
        } finally {
            Files.deleteIfExists(tempDir.resolve("openapi.json"));
            Files.deleteIfExists(tempDir.resolve("command-registry.json"));
            Files.deleteIfExists(tempDir);
        }

        Process proc = new ProcessBuilder(pythonExecutable(), root.resolve("tools/check_api_docs.py").toString())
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
    void publishedCommandFieldsEnforcesOas30NullableEnumNullableObjectAndNonNullRefs() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        Path root = findRepoRoot();
        JsonNode api = mapper.readTree(root.resolve("docs/api/openapi.json").toFile());

        // 1. 可空枚举引用：必须为 anyOf[{ $ref }, { type: object, nullable: true, enum: [null] }]，绝不可在无 type 的 allOf 上打 nullable
        JsonNode nullableEnumRef = api.at("/components/schemas/CommandsMerchantReview/properties/sellerType");
        assertFalse(nullableEnumRef.has("allOf"), "可空引用属性不得使用违反 OAS 3.0.3 的 allOf+nullable 结构");
        assertFalse(nullableEnumRef.has("nullable"), "无顶层 type 的组合 Schema 不得直接声明 nullable");
        assertTrue(nullableEnumRef.has("anyOf"), "可空枚举引用属性必须使用标准 anyOf 组合 null 分支");
        PublishedCommandFields.verifySchemaValue(
                api, nullableEnumRef, NullNode.getInstance(), "CommandsMerchantReview.sellerType");
        PublishedCommandFields.verifySchemaValue(
                api, nullableEnumRef, TextNode.valueOf("SELF_OPERATED"), "CommandsMerchantReview.sellerType");
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, nullableEnumRef, TextNode.valueOf("BOGUS_SELLER_TYPE"), "CommandsMerchantReview.sellerType"));
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, nullableEnumRef, mapper.createObjectNode(), "CommandsMerchantReview.sellerType"));

        // 2. 可空对象引用：EnrichedMERCHANTSStaff._storefront + attachDocAndNullability 生成的可空对象引用
        Map<String, Object> generatedNullableObj = ApiDocumentationCatalog.attachDocAndNullability(
                Map.of("$ref", "#/components/schemas/Delivery"), "可选收货地址对象", true);
        JsonNode nullableObjNode = mapper.valueToTree(generatedNullableObj);
        assertTrue(nullableObjNode.has("anyOf"));
        assertFalse(nullableObjNode.has("nullable"));
        PublishedCommandFields.verifySchemaValue(
                api, nullableObjNode, NullNode.getInstance(), "TestNullableDelivery");
        ObjectNode incompleteDelivery = mapper.createObjectNode().put("method", "SHIP");
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, nullableObjNode, incompleteDelivery, "TestNullableDelivery"));

        JsonNode enrichedStorefront = api.at("/components/schemas/EnrichedMERCHANTSStaff/properties/_storefront");
        assertTrue(enrichedStorefront.has("anyOf"));
        PublishedCommandFields.verifySchemaValue(
                api, enrichedStorefront, NullNode.getInstance(), "EnrichedMERCHANTSStaff._storefront");

        // 3. 非空引用（对象与枚举）：保持 allOf: [{ $ref }]，严格拒绝 null
        JsonNode requiredObjRef = api.at("/components/schemas/CommandsPreview/properties/delivery");
        assertTrue(requiredObjRef.has("allOf"), "非空引用型属性使用标准 allOf 包装 $ref 以承载 description");
        assertFalse(requiredObjRef.has("nullable"));
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, requiredObjRef, NullNode.getInstance(), "CommandsPreview.delivery"));

        JsonNode requiredEnumRef = api.at("/components/schemas/CommandsMerchantSellerTypeChange/properties/sellerType");
        assertTrue(requiredEnumRef.has("allOf"));
        PublishedCommandFields.verifySchemaValue(
                api, requiredEnumRef, TextNode.valueOf("FACTORY"), "CommandsMerchantSellerTypeChange.sellerType");
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, requiredEnumRef, NullNode.getInstance(), "CommandsMerchantSellerTypeChange.sellerType"));

        // 4. 负向证伪：旧版错误的 { allOf: [{ $ref }], nullable: true } 在修复后的 PublishedCommandFields 下必须拒绝 null
        ObjectNode brokenOldAllOfNullable = mapper.readTree("""
                {"allOf":[{"$ref":"#/components/schemas/SellerType"}],"nullable":true}
                """).deepCopy();
        assertThrows(AssertionFailedError.class, () -> PublishedCommandFields.verifySchemaValue(
                api, brokenOldAllOfNullable, NullNode.getInstance(), "BrokenAllOfNullable"));

        // 5. 生产 ApiRouter.httpStatus 与文档目录注册完全一致
        assertEquals(400, ApiRouter.httpStatus("INVALID_REQUEST"));
        assertEquals(413, ApiRouter.httpStatus("REQUEST_TOO_LARGE"));
        assertEquals(500, ApiRouter.httpStatus("INTERNAL_ERROR"));
        assertEquals(409, ApiRouter.httpStatus("VERSION_CONFLICT"));
        for (var entry : ApiDocumentationCatalog.ERROR_CODES.entrySet()) {
            assertEquals(ApiRouter.httpStatus(entry.getKey()), entry.getValue().httpStatus(),
                    "文档错误码 HTTP 状态与生产 ApiRouter.httpStatus 不一致: " + entry.getKey());
        }
    }

    @Test
    void negativeFalsificationProvesGatesCatchOas30NullDriftStateConstantsAndCrossOpErrors() throws Exception {
        Path root = findRepoRoot();
        String pythonNegativeSuite = """
                import copy, json, sys
                from pathlib import Path
                from openapi_schema_validator import OAS30Validator
                sys.path.insert(0, str(Path('tools').resolve()))
                import check_response_coverage as cov
                import check_api_docs as docs

                def expect_fail(label, fn):
                    try:
                        fn()
                    except (AssertionError, ValueError) as exc:
                        return str(exc)
                    raise RuntimeError(f"Expected gate failure for [{label}], but it passed!")

                # 1. structural_shape MUST preserve business properties named 'title' and 'description'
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
                assert cov.structural_shape(runtime_model) != cov.structural_shape(drifted_title_type)

                # 2. P1-01: OAS 3.0.3 $ref siblings, allOf+nullable without type, and enum+nullable without null MUST all fail!
                expect_fail("$ref sibling description", lambda: docs.assert_no_ref_siblings({
                    "components": {"schemas": {"Bad": {"properties": {
                        "delivery": {"$ref": "#/components/schemas/Delivery", "description": "不允许同级属性"}
                    }}}}
                }))

                comp = {
                    "BranchA": {"type": "object", "required": ["kind"], "properties": {"kind": {"type": "string"}, "a": {"type": "integer"}}},
                    "BranchB": {"type": "object", "required": ["kind"], "properties": {"kind": {"type": "string"}, "b": {"type": "integer"}}},
                    "MyEnum": {"type": "string", "enum": ["ALPHA", "BETA"]},
                }
                broken_allof_nullable = {"allOf": [{"$ref": "#/components/schemas/MyEnum"}], "nullable": True}
                expect_fail("allOf + nullable without type schema lint", lambda: docs.assert_oas30_schema_semantics(
                    broken_allof_nullable, "test.brokenAllOfNullable"
                ))
                # Even in oas30_to_jsonschema + OAS30Validator directly, null MUST be rejected on broken allOf+nullable!
                expect_fail("OAS30Validator rejects null on allOf+nullable", lambda: docs.validate_oas30_instance(
                    None, broken_allof_nullable, comp, "test.oas30BrokenAllOf"
                ))
                converted_broken = docs.oas30_to_jsonschema(broken_allof_nullable)
                converted_comp = {k: docs.oas30_to_jsonschema(v) for k, v in comp.items()}
                assert len(list(docs.build_validator(broken_allof_nullable, converted_comp).iter_errors(None))) > 0, (
                    "oas30_to_jsonschema must NOT relax null on allOf without type!"
                )

                broken_enum_nullable = {"type": "string", "enum": ["ALPHA", "BETA"], "nullable": True}
                expect_fail("enum + nullable without None in enum lint", lambda: docs.assert_oas30_schema_semantics(
                    broken_enum_nullable, "test.brokenEnumNullable"
                ))
                expect_fail("OAS30Validator rejects null on enum without null", lambda: docs.validate_oas30_instance(
                    None, broken_enum_nullable, comp, "test.oas30BrokenEnum"
                ))
                assert len(list(docs.build_validator(broken_enum_nullable, converted_comp).iter_errors(None))) > 0, (
                    "oas30_to_jsonschema must NOT bypass enum constraint when nullable=True!"
                )

                # Valid OAS 3.0.3 nullable enum ref, nullable object ref, and non-null ref
                oas_null_branch = {"type": "object", "nullable": True, "enum": [None]}
                rich_schema = {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["rate", "code", "at", "nonNullRef"],
                    "properties": {
                        "rate": {"type": "number", "minimum": 0.5, "maximum": 99.5},
                        "code": {"type": "string", "minLength": 3, "maxLength": 6, "pattern": "^[A-Z0-9]+$"},
                        "at": {"type": "string", "format": "date-time"},
                        "nonNullRef": {"allOf": [{"$ref": "#/components/schemas/BranchA"}]},
                        "optObjRef": {"anyOf": [{"$ref": "#/components/schemas/BranchA"}, oas_null_branch]},
                        "optEnumRef": {"anyOf": [{"$ref": "#/components/schemas/MyEnum"}, oas_null_branch]},
                    },
                }
                valid_sample = {
                    "rate": 12.5,
                    "code": "AB12",
                    "at": "2026-11-30T08:00:00Z",
                    "nonNullRef": {"kind": "x"},
                    "optObjRef": None,
                    "optEnumRef": None,
                }
                docs.validate_example_against_schema(valid_sample, rich_schema, comp, "test.richValidNulls")
                docs.validate_example_against_schema(
                    {**valid_sample, "optObjRef": {"kind": "y", "a": 3}, "optEnumRef": "ALPHA"},
                    rich_schema, comp, "test.richValidPopulated"
                )
                expect_fail("null on non-nullable allOf $ref", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "nonNullRef": None}, rich_schema, comp, "test.nonNullRef"
                ))
                expect_fail("empty object on nullable object $ref", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "optObjRef": {}}, rich_schema, comp, "test.emptyOptObjRef"
                ))
                expect_fail("empty object on nullable enum $ref", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "optEnumRef": {}}, rich_schema, comp, "test.emptyOptEnumRef"
                ))
                expect_fail("invalid enum string on nullable enum $ref", lambda: docs.validate_example_against_schema(
                    {**valid_sample, "optEnumRef": "GAMMA"}, rich_schema, comp, "test.badOptEnumRef"
                ))

                # 3. P2-03: Ordinary uppercase state/scene/SQL constants MUST NOT be treated as error codes!
                api = json.loads(Path("docs/api/openapi.json").read_text(encoding="utf-8"))
                reg = json.loads(Path("docs/api/command-registry.json").read_text(encoding="utf-8"))
                src_codes = docs.collect_source_error_codes(Path("."))
                op_codes = docs.collect_operation_error_codes(Path("."))

                for non_error_const in ("ACTIVE", "PAID", "SHIPPED", "REQUESTED", "APPROVED", "MATCHED", "CLEARANCE", "WHOLESALE", "SELF_OPERATED"):
                    assert non_error_const not in src_codes, f"State/domain constant leaked into source error codes: {non_error_const}"

                state_confused_api = copy.deepcopy(api)
                state_confused_api["paths"]["/api/commands/order.place"]["post"]["description"] += "\\n| `ACTIVE` | 422 | 普通状态常量冒充错误码 | 假建议 |"
                expect_fail("ordinary state constant ACTIVE as error code", lambda: docs.run_checks(state_confused_api, reg, src_codes, op_codes))

                paid_confused_api = copy.deepcopy(api)
                paid_confused_api["paths"]["/api/commands/payment.create"]["post"]["description"] += "\\n| `PAID` | 422 | 支付状态常量冒充错误码 | 假建议 |"
                expect_fail("ordinary state constant PAID as error code", lambda: docs.run_checks(paid_confused_api, reg, src_codes, op_codes))

                # 4. P2-03: Real error code misattributed to an unrelated operation MUST fail!
                assert "INVALID_PICKUP_CODE" in src_codes
                cross_op_api = copy.deepcopy(api)
                cross_op_api["paths"]["/api/commands/merchant.apply"]["post"]["description"] += "\\n| `INVALID_PICKUP_CODE` | 422 | 跨接口张冠李戴真实错误码 | 假建议 |"
                expect_fail("cross-operation error code misattribution", lambda: docs.run_checks(cross_op_api, reg, src_codes, op_codes))

                reply_wrong_code_api = copy.deepcopy(api)
                reply_wrong_code_api["paths"]["/api/commands/appointment.reply"]["post"]["description"] += "\\n| `INVALID_APPOINTMENT_STATE` | 422 | 仅取消接口可抛的错误码 | 假建议 |"
                expect_fail("appointment.reply misattributed INVALID_APPOINTMENT_STATE", lambda: docs.run_checks(reply_wrong_code_api, reg, src_codes, op_codes))

                # 5. P2-03: HTTP status mismatch against production ApiRouter.httpStatus MUST fail!
                bad_invalid_req_status = copy.deepcopy(api)
                bad_invalid_req_status["paths"]["/api/auth/register"]["post"]["description"] += "\\n| `INVALID_REQUEST` | 422 | 错误写成422而非400 | 假建议 |"
                expect_fail("INVALID_REQUEST documented as 422 instead of 400", lambda: docs.run_checks(bad_invalid_req_status, reg, src_codes, op_codes))

                bad_status_api = copy.deepcopy(api)
                bad_status_api["paths"]["/api/commands/order.place"]["post"]["description"] += "\\n| `VERSION_CONFLICT` | 422 | 状态码写错 | 假建议 |"
                expect_fail("mismatched HTTP status against ApiRouter", lambda: docs.run_checks(bad_status_api, reg, src_codes, op_codes))

                print("NEGATIVE_FALSIFICATION_OK")
                """;

        Process proc = new ProcessBuilder(pythonExecutable(), "-")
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
