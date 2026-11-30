#!/usr/bin/env python3
"""API 契约与接口文档质量门禁（防退化 + 反敷衍审查 + 示例结构一致性校验）。"""
from pathlib import Path
import json
import re
import sys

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


def validate_example_against_schema(example, schema: dict, schemas: dict, where: str) -> None:
    if "$ref" in schema:
        ref_name = schema["$ref"].rsplit("/", 1)[-1]
        validate_example_against_schema(example, schemas[ref_name], schemas, f"{where}({ref_name})")
        return
    if example is None:
        if not schema.get("nullable"):
            raise AssertionError(f"{where}: 示例值为 null，但 schema 未声明 nullable=true")
        return
    if "oneOf" in schema or "anyOf" in schema:
        variants = schema.get("oneOf") or schema.get("anyOf")
        for v in variants:
            try:
                validate_example_against_schema(example, v, schemas, where)
                return
            except AssertionError:
                pass
        raise AssertionError(f"{where}: 示例未匹配任一联合类型分支")
    if "enum" in schema:
        if example not in schema["enum"]:
            raise AssertionError(f"{where}: 示例枚举值 {example!r} 不在允许集合 {schema['enum']} 中")
        return
    kind = schema.get("type")
    if kind == "object":
        if not isinstance(example, dict):
            raise AssertionError(f"{where}: 期望 object 示例，实际为 {type(example).__name__}")
        props = schema.get("properties")
        if props is not None:
            req = set(schema.get("required", []))
            missing = req - set(example.keys())
            if missing:
                raise AssertionError(f"{where}: 示例缺少必填字段 {sorted(missing)}")
            if schema.get("additionalProperties") is False:
                extra = set(example.keys()) - set(props.keys())
                if extra:
                    raise AssertionError(f"{where}: 示例包含未声明字段 {sorted(extra)}")
            for k, v in example.items():
                if k in props:
                    validate_example_against_schema(v, props[k], schemas, f"{where}.{k}")
        elif isinstance(schema.get("additionalProperties"), dict):
            for k, v in example.items():
                validate_example_against_schema(v, schema["additionalProperties"], schemas, f"{where}[{k}]")
    elif kind == "array":
        if not isinstance(example, list):
            raise AssertionError(f"{where}: 期望 array 示例，实际为 {type(example).__name__}")
        for idx, item in enumerate(example):
            validate_example_against_schema(item, schema["items"], schemas, f"{where}[{idx}]")
    elif kind == "string":
        if not isinstance(example, str):
            raise AssertionError(f"{where}: 期望 string 示例，实际为 {type(example).__name__}")
    elif kind == "integer":
        if isinstance(example, bool) or not isinstance(example, int):
            raise AssertionError(f"{where}: 期望 integer 示例，实际为 {type(example).__name__}")
    elif kind == "boolean":
        if not isinstance(example, bool):
            raise AssertionError(f"{where}: 期望 boolean 示例，实际为 {type(example).__name__}")


def walk_and_verify_properties(node, where: str, counter: list[int]) -> None:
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
        for union_key in ("anyOf", "oneOf"):
            if isinstance(node.get(union_key), list):
                for idx, branch in enumerate(node[union_key]):
                    walk_and_verify_properties(branch, f"{where}.{union_key}[{idx}]", counter)


def run_checks() -> dict:
    api = json.loads(OPENAPI.read_text(encoding="utf-8"))
    reg = json.loads(REGISTRY.read_text(encoding="utf-8"))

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

    op_count = 0
    seen_op_ids = set()
    param_count = 0
    example_count = 0
    inline_prop_counter = [0]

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

            for prm in op.get("parameters") or []:
                param_count += 1
                pname = prm.get("name", "")
                assert_meaningful_cn(f"{label}.param[{pname}]", prm.get("description", ""), field_name=pname, min_len=6)

            rb_json = ((op.get("requestBody") or {}).get("content") or {}).get("application/json") or {}
            if "example" in rb_json:
                example_count += 1
                validate_example_against_schema(rb_json["example"], rb_json["schema"], schemas, f"{label}.requestExample")

            responses = op.get("responses") or {}
            assert "default" in responses, f"{label}: 缺少 default 错误响应契约"
            r200_json = ((responses.get("200") or {}).get("content") or {}).get("application/json") or {}
            if r200_json:
                walk_and_verify_properties(r200_json.get("schema", {}), f"{label}.response200", inline_prop_counter)
                if "example" in r200_json:
                    example_count += 1
                    validate_example_against_schema(
                        r200_json["example"], r200_json["schema"], schemas, f"{label}.responseExample"
                    )

    assert example_count >= 25, f"核心接口请求/响应真实示例数量不足: {example_count}"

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
        "schemas": len(schemas),
        "enums": enum_count,
        "schemaPropertiesDocumented": schema_prop_counter[0],
        "inlineResponsePropertiesDocumented": inline_prop_counter[0],
        "parametersDocumented": param_count,
        "validatedExamples": example_count,
    }


def main() -> int:
    stats = run_checks()
    print("API_DOCS_GATE_OK", json.dumps(stats, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
