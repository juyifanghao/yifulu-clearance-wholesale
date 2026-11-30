#!/usr/bin/env python3
"""API 契约与接口文档质量门禁（OAS 3.0.3 $ref 标准兼容 + jsonschema 完整校验 + 源码错误码一致性 + 反敷衍审查）。"""
from __future__ import annotations

import datetime
import json
import re
import sys
from pathlib import Path
from typing import Any

import jsonschema

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
OPENAPI = ROOT / "docs/api/openapi.json"
REGISTRY = ROOT / "docs/api/command-registry.json"

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
FOLDER_PREFIX_RE = re.compile(
    r"^(0[1-9]|1[0-7]) [\u4e00-\u9fffA-Za-z0-9]+(?: [\u4e00-\u9fffA-Za-z0-9]+)*(?:/[\u4e00-\u9fffA-Za-z0-9]+(?: [\u4e00-\u9fffA-Za-z0-9]+)*)*$"
)
SLOP_PATTERNS = [
    re.compile(r"^[A-Za-z0-9_.\-\s]+$"),
    re.compile(r"^[A-Za-z0-9_]+\s*(字段|属性|参数|值|信息|对象|列表)$"),
    re.compile(r"^(字段|属性|参数|待补充|暂无|TODO|TBD|无说明)$", re.I),
]
MONEY_FIELDS_EXTRA = {"freightHeld", "freightPaid", "cents"}
RFC3339_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$"
)
ERROR_TABLE_ROW_RE = re.compile(r"^\|\s*`([A-Z0-9_]+)`\s*\|\s*(\d{3})\s*\|", re.MULTILINE)

FORMAT_CHECKER = jsonschema.FormatChecker()


@FORMAT_CHECKER.checks("date-time", raises=ValueError)
def _check_rfc3339_datetime(value: Any) -> bool:
    if not isinstance(value, str):
        return True
    if not RFC3339_RE.match(value):
        raise ValueError(f"invalid RFC3339 date-time: {value!r}")
    datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
    return True


def assert_meaningful_cn(label: str, text: str, field_name: str = "", min_len: int = 4) -> None:
    if not isinstance(text, str) or not text.strip():
        raise AssertionError(f"{label}: 缺少中文说明")
    s = text.strip()
    if len(s) < min_len:
        raise AssertionError(f"{label}: 说明过短（<{min_len}字符）: {s!r}")
    if not CJK_RE.search(s):
        raise AssertionError(f"{label}: 必须包含中文业务语义说明: {s!r}")
    for pat in SLOP_PATTERNS:
        if pat.match(s):
            raise AssertionError(f"{label}: 检测到敷衍占位描述: {s!r}")
    if field_name:
        low = s.lower()
        fn = field_name.lower()
        if low in {f"{fn}字段", f"{fn}属性", f"{fn}参数", f"{fn} 字段", f"{fn} 属性"}:
            raise AssertionError(f"{label}: 严禁使用 '{field_name}字段' 式无意义描述: {s!r}")
        if (field_name.endswith("Cents") or field_name in MONEY_FIELDS_EXTRA) and "分" not in s:
            raise AssertionError(f"{label}: 金额字段 {field_name!r} 必须明确注明人民币“分”单位: {s!r}")


def assert_no_ref_siblings(node: Any, where: str = "openapi") -> None:
    """OpenAPI 3.0.3 Reference Object 严禁附带 description/nullable 等同级属性（会被标准解析器忽略）。"""
    if isinstance(node, dict):
        if "$ref" in node and set(node.keys()) != {"$ref"}:
            siblings = sorted(k for k in node.keys() if k != "$ref")
            raise AssertionError(
                f"{where}: 检测到违反 OpenAPI 3.0.3 规范的 $ref 同级属性 {siblings}；请改用 allOf 组合结构"
            )
        for k, v in node.items():
            assert_no_ref_siblings(v, f"{where}.{k}")
    elif isinstance(node, list):
        for idx, item in enumerate(node):
            assert_no_ref_siblings(item, f"{where}[{idx}]")


def oas30_to_jsonschema(node: Any) -> Any:
    """将 OpenAPI 3.0.3 Schema 递归转换为严格的 JSON Schema Draft-7 结构，完整支持 nullable/oneOf/allOf/anyOf/format/range。"""
    if isinstance(node, list):
        return [oas30_to_jsonschema(item) for item in node]
    if not isinstance(node, dict):
        return node
    if "$ref" in node:
        assert_no_ref_siblings(node, "$ref")
        return {"$ref": node["$ref"]}

    is_nullable = node.get("nullable") is True
    converted: dict[str, Any] = {}
    for k, v in node.items():
        if k in {"nullable", "x-apifox-enum", "x-apifox-orders", "x-access", "example", "examples"}:
            continue
        if k == "properties" and isinstance(v, dict):
            converted[k] = {prop_name: oas30_to_jsonschema(prop_schema) for prop_name, prop_schema in v.items()}
        elif k in {"items", "additionalProperties"} and isinstance(v, dict):
            converted[k] = oas30_to_jsonschema(v)
        elif k in {"allOf", "anyOf", "oneOf"} and isinstance(v, list):
            converted[k] = [oas30_to_jsonschema(branch) for branch in v]
        else:
            converted[k] = v

    if is_nullable:
        if converted.get("enum") == [None]:
            return {"type": "null"}
        return {"anyOf": [converted, {"type": "null"}]}
    return converted


def build_validator(schema: dict[str, Any], converted_components: dict[str, Any]) -> jsonschema.Draft7Validator:
    target = oas30_to_jsonschema(schema)
    doc_schema = {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "components": {"schemas": converted_components},
        **target,
    }
    jsonschema.Draft7Validator.check_schema(doc_schema)
    return jsonschema.Draft7Validator(doc_schema, format_checker=FORMAT_CHECKER)


def validate_example_against_schema(
    example: Any,
    schema: dict[str, Any],
    schemas: dict[str, Any],
    where: str,
    converted_cache: dict[str, Any] | None = None,
) -> None:
    components = (
        converted_cache
        if converted_cache is not None
        else {name: oas30_to_jsonschema(sdef) for name, sdef in schemas.items()}
    )
    validator = build_validator(schema, components)
    errors = sorted(validator.iter_errors(example), key=lambda err: list(err.absolute_path))
    if errors:
        first = errors[0]
        loc = ".".join(str(p) for p in first.absolute_path)
        full_where = f"{where}.{loc}" if loc else where
        raise AssertionError(f"{full_where}: 示例未通过 OpenAPI 3.0/JSON Schema 严格校验: {first.message}")


def router_http_status(code: str) -> int:
    """严格镜像 ApiRouter.status(String code) 的 HTTP 状态码映射规则。"""
    if code == "RATE_LIMITED":
        return 429
    if code in {"UNAUTHORIZED", "INVALID_CREDENTIALS"}:
        return 401
    if code == "NOT_FOUND":
        return 404
    if (
        "FORBIDDEN" in code
        or code in {"MAKER_CHECKER_REQUIRED", "ACCOUNT_DISABLED", "SUPPLIER_DISABLED", "PC_STOREFRONT_DISABLED"}
    ):
        return 403
    if (
        "CONFLICT" in code
        or "REPREVIEW" in code
        or code
        in {
            "OUT_OF_STOCK",
            "IDEMPOTENCY_CONFLICT",
            "ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
            "LAST_ADMIN_CANNOT_BE_REMOVED",
            "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
        }
    ):
        return 409
    if code.endswith("NOT_CONFIGURED") or code == "PAYMENT_CHANNEL_NOT_ENABLED":
        return 503
    return 422


def collect_source_error_codes(root: Path = ROOT) -> set[str]:
    """扫描生产 Java 源码中的真实业务错误码常量（含 Checks.text / Checks.notNull 派生码）。"""
    codes: set[str] = set()
    for java_file in root.rglob("*.java"):
        rel = java_file.relative_to(root).as_posix()
        if "/src/main/java/" not in f"/{rel}":
            continue
        text = java_file.read_text(encoding="utf-8")
        for match in re.finditer(r'"([A-Z][A-Z0-9_]{2,})"', text):
            codes.add(match.group(1))
        for match in re.finditer(r'Checks\.text\([^,]+,\s*"([A-Z0-9_]+)"', text):
            codes.add("INVALID_" + match.group(1))
        for match in re.finditer(r'Checks\.notNull\([^,]+,\s*"([A-Z0-9_]+)"', text):
            codes.add("MISSING_" + match.group(1))
    return codes


def walk_and_verify_properties(node: Any, where: str, counter: list[int]) -> None:
    if isinstance(node, dict):
        if isinstance(node.get("properties"), dict):
            for fname, fschema in node["properties"].items():
                counter[0] += 1
                assert_meaningful_cn(f"{where}.{fname}", fschema.get("description", ""), field_name=fname, min_len=6)
                walk_and_verify_properties(fschema, f"{where}.{fname}", counter)
        if "items" in node:
            walk_and_verify_properties(node["items"], f"{where}[]", counter)
        if isinstance(node.get("additionalProperties"), dict):
            walk_and_verify_properties(node["additionalProperties"], f"{where}{{}}", counter)
        for union_key in ("allOf", "anyOf", "oneOf"):
            if isinstance(node.get(union_key), list):
                for idx, branch in enumerate(node[union_key]):
                    walk_and_verify_properties(branch, f"{where}.{union_key}[{idx}]", counter)


def run_checks(
    api_data: dict[str, Any] | None = None,
    reg_data: dict[str, Any] | None = None,
    source_codes: set[str] | None = None,
) -> dict[str, Any]:
    api = api_data if api_data is not None else json.loads(OPENAPI.read_text(encoding="utf-8"))
    reg = reg_data if reg_data is not None else json.loads(REGISTRY.read_text(encoding="utf-8"))
    valid_error_codes = source_codes if source_codes is not None else collect_source_error_codes(ROOT)

    assert_no_ref_siblings(api, "openapi")

    tags = api.get("tags") or []
    assert len(tags) == 17, f"期望 17 个顶层业务域 tags，实际 {len(tags)}"
    defined_tag_names = set()
    for t in tags:
        name = t.get("name", "")
        assert FOLDER_PREFIX_RE.match(name), f"顶层 tag 命名不符合编号规范: {name!r}"
        assert_meaningful_cn(f"tag[{name}].description", t.get("description", ""), min_len=8)
        defined_tag_names.add(name)

    paths = api.get("paths") or {}
    schemas = (api.get("components") or {}).get("schemas") or {}
    converted_components = {name: oas30_to_jsonschema(sdef) for name, sdef in schemas.items()}

    op_count = 0
    seen_op_ids = set()
    param_count = 0
    example_count = 0
    inline_prop_counter = [0]
    verified_error_rows = 0

    for path, methods in paths.items():
        for method, op in methods.items():
            op_count += 1
            label = f"{method.upper()} {path}"
            op_id = op.get("operationId", "")
            assert op_id and re.fullmatch(r"[A-Za-z0-9_]+", op_id), f"{label}: 非法或缺失 operationId: {op_id!r}"
            assert op_id not in seen_op_ids, f"{label}: 重复 operationId: {op_id!r}"
            seen_op_ids.add(op_id)
            if path.startswith("/api/commands/"):
                cmd = path.removeprefix("/api/commands/")
                expected_id = cmd.replace(".", "_")
                assert op_id == expected_id, f"{label}: 写命令 operationId 必须保持兼容 {expected_id!r}，实际 {op_id!r}"

            summary = op.get("summary", "")
            assert_meaningful_cn(f"{label}.summary", summary, min_len=4)
            assert "." not in summary or not summary.startswith(tuple(c.split(".")[0] + "." for c in reg)), (
                f"{label}: summary 不得直接回退为内部命令名: {summary!r}"
            )

            op_tags = op.get("tags") or []
            assert len(op_tags) >= 1 and op_tags[0] in defined_tag_names, (
                f"{label}: tags 缺失或未在根 tags 中声明: {op_tags!r}"
            )
            folder = op.get("x-apifox-folder", "")
            assert FOLDER_PREFIX_RE.match(folder) and folder.startswith(op_tags[0]), (
                f"{label}: x-apifox-folder 必须与一级业务域一致且符合多级目录规范: {folder!r}"
            )

            desc = op.get("description", "")
            assert_meaningful_cn(f"{label}.description", desc, min_len=40)
            for required_heading in ("### 鉴权与数据作用域", "### 幂等与重试语义", "### 业务约束与前置条件", "### 响应载荷说明"):
                assert required_heading in desc, f"{label}: description 缺少章节 {required_heading!r}"
            if path.startswith("/api/commands/"):
                assert "Idempotency-Key" in desc and "### 常见业务错误码" in desc, (
                    f"{label}: 写命令描述必须包含 Idempotency-Key 幂等规则与常见业务错误码表"
                )

            for match in ERROR_TABLE_ROW_RE.finditer(desc):
                code_str, documented_http = match.group(1), int(match.group(2))
                assert code_str in valid_error_codes, (
                    f"{label}: 错误码 {code_str!r} 未在生产 Java 源码中找到真实抛出点（禁止编造或改写错误码）"
                )
                actual_http = router_http_status(code_str)
                assert documented_http == actual_http, (
                    f"{label}: 错误码 {code_str!r} 文档 HTTP 状态码 {documented_http} != ApiRouter 真实状态码 {actual_http}"
                )
                verified_error_rows += 1

            for prm in op.get("parameters") or []:
                param_count += 1
                pname = prm.get("name", "")
                assert_meaningful_cn(f"{label}.param[{pname}]", prm.get("description", ""), field_name=pname, min_len=6)
                if "example" in prm and isinstance(prm.get("schema"), dict):
                    validate_example_against_schema(
                        prm["example"], prm["schema"], schemas, f"{label}.param[{pname}].example", converted_components
                    )

            rb_json = ((op.get("requestBody") or {}).get("content") or {}).get("application/json") or {}
            if "example" in rb_json:
                example_count += 1
                validate_example_against_schema(
                    rb_json["example"], rb_json["schema"], schemas, f"{label}.requestExample", converted_components
                )

            responses = op.get("responses") or {}
            assert "default" in responses, f"{label}: 缺少 default 错误响应契约"
            r200_json = ((responses.get("200") or {}).get("content") or {}).get("application/json") or {}
            if r200_json:
                walk_and_verify_properties(r200_json.get("schema", {}), f"{label}.response200", inline_prop_counter)
                if "example" in r200_json:
                    example_count += 1
                    validate_example_against_schema(
                        r200_json["example"],
                        r200_json["schema"],
                        schemas,
                        f"{label}.responseExample",
                        converted_components,
                    )

    assert example_count >= 25, f"核心接口请求/响应示例数量不足: {example_count}"
    assert verified_error_rows >= 300, f"校验到的业务错误码映射行数异常偏低: {verified_error_rows}"

    schema_prop_counter = [0]
    enum_count = 0
    for sname, sdef in schemas.items():
        assert_meaningful_cn(f"schema[{sname}].title", sdef.get("title", ""), min_len=4)
        assert_meaningful_cn(f"schema[{sname}].description", sdef.get("description", ""), min_len=10)
        if "enum" in sdef:
            enum_count += 1
            apifox_enum = sdef.get("x-apifox-enum") or []
            assert [x.get("value") for x in apifox_enum] == sdef["enum"], (
                f"schema[{sname}]: x-apifox-enum 值列表与 enum 不一致"
            )
            for item in apifox_enum:
                assert_meaningful_cn(f"schema[{sname}].enum[{item['value']}].name", item.get("name", ""), min_len=2)
                assert_meaningful_cn(
                    f"schema[{sname}].enum[{item['value']}].description", item.get("description", ""), min_len=6
                )
        else:
            walk_and_verify_properties(sdef, f"schema[{sname}]", schema_prop_counter)

    return {
        "operations": op_count,
        "chineseSummaryCoverage": "100%",
        "folderAndTagCoverage": "100%",
        "descriptionCoverage": "100%",
        "zeroRefSiblingViolations": True,
        "schemas": len(schemas),
        "enums": enum_count,
        "schemaPropertiesDocumented": schema_prop_counter[0],
        "inlineResponsePropertiesDocumented": inline_prop_counter[0],
        "parametersDocumented": param_count,
        "validatedExamples": example_count,
        "verifiedErrorCodeMappings": verified_error_rows,
    }


def main() -> int:
    stats = run_checks()
    print("API_DOCS_GATE_OK", json.dumps(stats, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
