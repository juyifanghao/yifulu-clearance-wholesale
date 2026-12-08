#!/usr/bin/env python3
"""API 契约与接口文档质量门禁（OAS 3.0.3 标准语义 + 独立 OAS30Validator 校验 + 接口级错误码归属 + 反敷衍审查）。"""
from __future__ import annotations

import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

try:
    import jsonschema
    from openapi_schema_validator import OAS30Validator, oas30_format_checker
    from referencing import Registry, Resource
    from referencing.jsonschema import DRAFT4
except ModuleNotFoundError:  # pragma: no cover - stdlib-only unit test environments (e.g. pr-governance)
    jsonschema = None  # type: ignore[assignment]
    OAS30Validator = None  # type: ignore[assignment,misc]
    oas30_format_checker = None  # type: ignore[assignment]
    Registry = Any  # type: ignore[assignment,misc]
    Resource = None  # type: ignore[assignment,misc]
    DRAFT4 = None  # type: ignore[assignment]

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[1]
OPENAPI = ROOT / "docs/api/openapi.json"
REGISTRY = ROOT / "docs/api/command-registry.json"
OAS_DOC_URI = "https://market.yifulu.local/openapi.json"
OAS30_ALLOWED_TYPES = {"string", "number", "integer", "boolean", "array", "object"}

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
STRING_LITERAL_RE = re.compile(r'"([A-Z][A-Z0-9_]{2,})"')

def _validate_rfc3339(value: Any) -> bool:
    if not isinstance(value, str):
        return True
    if not RFC3339_RE.match(value):
        raise ValueError(f"invalid RFC3339 date-time: {value!r}")
    datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
    return True


if jsonschema is not None and oas30_format_checker is not None:
    FORMAT_CHECKER = jsonschema.FormatChecker()
    OAS30_STRICT_FORMAT_CHECKER = jsonschema.FormatChecker()
    for _fmt, (_fn, _raises) in oas30_format_checker.checkers.items():
        OAS30_STRICT_FORMAT_CHECKER.checks(_fmt, raises=_raises)(_fn)
    FORMAT_CHECKER.checks("date-time", raises=ValueError)(_validate_rfc3339)
    OAS30_STRICT_FORMAT_CHECKER.checks("date-time", raises=ValueError)(_validate_rfc3339)
else:
    FORMAT_CHECKER = None  # type: ignore[assignment]
    OAS30_STRICT_FORMAT_CHECKER = None  # type: ignore[assignment]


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
                f"{where}: 检测到违反 OpenAPI 3.0.3 规范的 $ref 同级属性 {siblings}；请改用 allOf/anyOf 组合结构"
            )
        for k, v in node.items():
            assert_no_ref_siblings(v, f"{where}.{k}")
    elif isinstance(node, list):
        for idx, item in enumerate(node):
            assert_no_ref_siblings(item, f"{where}[{idx}]")


def assert_oas30_schema_semantics(schema: Any, where: str = "schema") -> None:
    """严格校验 OpenAPI 3.0.3 Schema Object 语义：禁止无 type 的 nullable、禁止 type=null/数组、禁止可空 enum 漏列 null。"""
    if not isinstance(schema, dict):
        return
    if "$ref" in schema:
        if set(schema.keys()) != {"$ref"}:
            siblings = sorted(k for k in schema.keys() if k != "$ref")
            raise AssertionError(f"{where}: $ref 不得携带同级属性 {siblings}")
        return
    if "type" in schema:
        t = schema["type"]
        if not isinstance(t, str) or t not in OAS30_ALLOWED_TYPES:
            raise AssertionError(f"{where}: OpenAPI 3.0.3 非法 type={t!r}（仅允许 {sorted(OAS30_ALLOWED_TYPES)}）")
    if "nullable" in schema:
        if not isinstance(schema["nullable"], bool):
            raise AssertionError(f"{where}: nullable 必须为布尔值")
        if "type" not in schema:
            raise AssertionError(
                f"{where}: 违反 OpenAPI 3.0.3 规范——在未显式声明 type 的 Schema（如 allOf/anyOf/oneOf）上标注了 nullable"
            )
        if schema["nullable"] is True and isinstance(schema.get("enum"), list) and None not in schema["enum"]:
            raise AssertionError(
                f"{where}: 违反 OpenAPI 3.0.3 规范——nullable=true 的枚举 Schema 未将 null 列入 enum，会导致 null 实例校验失败"
            )
    if isinstance(schema.get("properties"), dict):
        for prop_name, prop_schema in schema["properties"].items():
            assert_oas30_schema_semantics(prop_schema, f"{where}.properties.{prop_name}")
    if isinstance(schema.get("items"), dict):
        assert_oas30_schema_semantics(schema["items"], f"{where}.items")
    if isinstance(schema.get("additionalProperties"), dict):
        assert_oas30_schema_semantics(schema["additionalProperties"], f"{where}.additionalProperties")
    for comb in ("allOf", "anyOf", "oneOf"):
        if isinstance(schema.get(comb), list):
            for idx, sub in enumerate(schema[comb]):
                assert_oas30_schema_semantics(sub, f"{where}.{comb}[{idx}]")
    if isinstance(schema.get("not"), dict):
        assert_oas30_schema_semantics(schema["not"], f"{where}.not")


def oas30_to_jsonschema(node: Any) -> Any:
    """按 OpenAPI 3.0.3 规范将 Schema 转换为等价 JSON Schema Draft-7（仅在同一对象显式含 type 时扩展 null，绝不无条件放宽）。"""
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
        elif k in {"items", "additionalProperties", "not"} and isinstance(v, dict):
            converted[k] = oas30_to_jsonschema(v)
        elif k in {"allOf", "anyOf", "oneOf"} and isinstance(v, list):
            converted[k] = [oas30_to_jsonschema(branch) for branch in v]
        else:
            converted[k] = v

    if is_nullable and isinstance(converted.get("type"), str):
        converted["type"] = [converted["type"], "null"]
    return converted


def _qualify_oas_refs(node: Any, doc_uri: str = OAS_DOC_URI) -> Any:
    if isinstance(node, list):
        return [_qualify_oas_refs(item, doc_uri) for item in node]
    if isinstance(node, dict):
        if "$ref" in node and isinstance(node["$ref"], str) and node["$ref"].startswith("#/"):
            assert_no_ref_siblings(node, "$ref")
            return {"$ref": f"{doc_uri}{node['$ref']}"}
        out: dict[str, Any] = {}
        for k, v in node.items():
            if k == "properties" and isinstance(v, dict):
                out[k] = {pk: _qualify_oas_refs(pv, doc_uri) for pk, pv in v.items()}
            elif k in {"items", "additionalProperties", "not"} and isinstance(v, dict):
                out[k] = _qualify_oas_refs(v, doc_uri)
            elif k in {"allOf", "anyOf", "oneOf"} and isinstance(v, list):
                out[k] = [_qualify_oas_refs(branch, doc_uri) for branch in v]
            else:
                out[k] = v
        return out
    return node


def build_oas30_registry(schemas: dict[str, Any], doc_uri: str = OAS_DOC_URI) -> Registry:
    qualified_schemas = {name: _qualify_oas_refs(sdef, doc_uri) for name, sdef in schemas.items()}
    root_doc = {"openapi": "3.0.3", "components": {"schemas": qualified_schemas}}
    return Registry().with_resource(doc_uri, Resource.from_contents(root_doc, default_specification=DRAFT4))


def validate_oas30_instance(
    instance: Any,
    schema: dict[str, Any],
    schemas: dict[str, Any],
    where: str,
    oas_registry: Registry | None = None,
) -> None:
    """使用独立第三方 openapi-schema-validator (OAS30Validator) 执行原生 OpenAPI 3.0.3 元模型与实例校验。"""
    OAS30Validator.check_schema(schema)
    registry = oas_registry if oas_registry is not None else build_oas30_registry(schemas)
    qualified_target = _qualify_oas_refs(schema, OAS_DOC_URI)
    validator = OAS30Validator(qualified_target, registry=registry, format_checker=OAS30_STRICT_FORMAT_CHECKER)
    errors = sorted(validator.iter_errors(instance), key=lambda err: list(err.absolute_path))
    if errors:
        first = errors[0]
        loc = ".".join(str(p) for p in first.absolute_path)
        full_where = f"{where}.{loc}" if loc else where
        raise AssertionError(f"{full_where}: 未通过独立 OAS 3.0.3 (OAS30Validator) 实例校验: {first.message}")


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
    oas_registry: Registry | None = None,
) -> None:
    assert_oas30_schema_semantics(schema, where)
    validate_oas30_instance(example, schema, schemas, where, oas_registry=oas_registry)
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
        raise AssertionError(f"{full_where}: 示例未通过 JSON Schema Draft-7 严格校验: {first.message}")


def verify_oas30_reference_nullability_contracts(schemas: dict[str, Any], oas_registry: Registry) -> None:
    """使用独立 OAS30Validator 对契约中的可空枚举引用、可空对象引用与非空引用执行正反向实例验证。"""

    def must_pass(schema: dict[str, Any], value: Any, label: str) -> None:
        validate_oas30_instance(value, schema, schemas, label, oas_registry=oas_registry)

    def must_fail(schema: dict[str, Any], value: Any, label: str) -> None:
        try:
            validate_oas30_instance(value, schema, schemas, label, oas_registry=oas_registry)
        except AssertionError:
            return
        raise AssertionError(f"{label}: 期望独立 OAS30Validator 拒绝非法实例 {value!r}，但实际通过")

    # 1. 可空枚举引用：CommandsMerchantReview.sellerType & CommandsWholesaleCreate.fulfillmentMode
    seller_type_prop = schemas["CommandsMerchantReview"]["properties"]["sellerType"]
    must_pass(seller_type_prop, None, "CommandsMerchantReview.sellerType[null]")
    must_pass(seller_type_prop, "SELF_OPERATED", "CommandsMerchantReview.sellerType[valid]")
    must_fail(seller_type_prop, "BOGUS_SELLER_TYPE", "CommandsMerchantReview.sellerType[invalidEnum]")
    must_fail(seller_type_prop, {}, "CommandsMerchantReview.sellerType[emptyObject]")

    fulfill_prop = schemas["CommandsWholesaleCreate"]["properties"]["fulfillmentMode"]
    must_pass(fulfill_prop, None, "CommandsWholesaleCreate.fulfillmentMode[null]")
    must_pass(fulfill_prop, "COMPANY_WAREHOUSE", "CommandsWholesaleCreate.fulfillmentMode[valid]")
    must_fail(fulfill_prop, "INVALID_MODE", "CommandsWholesaleCreate.fulfillmentMode[invalidEnum]")
    must_fail(fulfill_prop, {}, "CommandsWholesaleCreate.fulfillmentMode[emptyObject]")

    # 2. 可空对象引用：EnrichedMERCHANTSStaff._storefront & EnrichedLISTINGSStaff._inventory
    storefront_prop = schemas["EnrichedMERCHANTSStaff"]["properties"]["_storefront"]
    must_pass(storefront_prop, None, "EnrichedMERCHANTSStaff._storefront[null]")
    must_pass(
        storefront_prop,
        {
            "id": "mer_01",
            "version": 1,
            "ownerId": "usr_01",
            "merchantId": "mer_01",
            "shopName": "易富路官方直营店",
            "intro": "全场源头直供",
            "servicePhone": "0571-88888888",
            "pickupAddress": "杭州市滨江区1号仓",
            "logoRef": "",
            "updatedAt": "2026-11-30T08:00:00Z",
        },
        "EnrichedMERCHANTSStaff._storefront[validObject]",
    )
    must_fail(storefront_prop, {}, "EnrichedMERCHANTSStaff._storefront[incompleteObject]")
    must_fail(storefront_prop, "not-an-object", "EnrichedMERCHANTSStaff._storefront[wrongType]")

    inventory_prop = schemas["EnrichedLISTINGSStaff"]["properties"]["_inventory"]
    must_pass(inventory_prop, None, "EnrichedLISTINGSStaff._inventory[null]")
    must_pass(
        inventory_prop,
        {
            "id": "stk_01",
            "version": 0,
            "merchantId": "mer_01",
            "onHand": 100,
            "reserved": 0,
            "sold": 0,
            "replenishable": True,
            "refundRestockQuota": 0,
            "frozenLegacyRestockQuota": 0,
        },
        "EnrichedLISTINGSStaff._inventory[validObject]",
    )
    must_fail(inventory_prop, {}, "EnrichedLISTINGSStaff._inventory[incompleteObject]")

    # 3. 非空引用：CommandsPreview.delivery（对象）& CommandsMerchantSellerTypeChange.sellerType（枚举）
    delivery_prop = schemas["CommandsPreview"]["properties"]["delivery"]
    must_pass(
        delivery_prop,
        {"method": "SHIP", "receiver": "张采购", "phone": "13800138000", "address": "浙江省杭州市"},
        "CommandsPreview.delivery[valid]",
    )
    must_fail(delivery_prop, None, "CommandsPreview.delivery[nullRejected]")

    req_enum_prop = schemas["CommandsMerchantSellerTypeChange"]["properties"]["sellerType"]
    must_pass(req_enum_prop, "FACTORY", "CommandsMerchantSellerTypeChange.sellerType[valid]")
    must_fail(req_enum_prop, None, "CommandsMerchantSellerTypeChange.sellerType[nullRejected]")


_HTTP_STATUS_CACHE: dict[str, int] = {}
_COMPILED_FALLBACK_CP: str | None = None


def _resolve_status_classpath(root: Path = ROOT) -> str:
    global _COMPILED_FALLBACK_CP
    router_src = root / "market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java"
    mapper_src = root / "market-trigger/src/main/java/com/yifulu/market/trigger/HttpStatusMapper.java"
    cat_src = root / "verification/java/com/yifulu/market/verification/ApiDocumentationCatalog.java"
    watched_sources = [router_src, cat_src]
    if mapper_src.is_file():
        watched_sources.append(mapper_src)
    watched_sources.extend(sorted(root.glob("market-*/src/main/java/**/*ErrorCode*.java")))
    src_mtime = max(p.stat().st_mtime for p in watched_sources)

    build_dir = root / ".build"
    build_router = build_dir / "com/yifulu/market/trigger/ApiRouter.class"
    build_cat = build_dir / "com/yifulu/market/verification/ApiDocumentationCatalog.class"
    if build_router.is_file() and build_cat.is_file():
        if min(build_router.stat().st_mtime, build_cat.stat().st_mtime) >= src_mtime:
            return str(build_dir)

    maven_entries = [
        root / "market-app/target/test-classes",
        root / "market-app/target/classes",
        root / "market-trigger/target/classes",
        root / "market-infrastructure/target/classes",
        root / "market-case/target/classes",
        root / "market-domain/target/classes",
        root / "market-api/target/classes",
        root / "market-types/target/classes",
    ]
    mvn_router = root / "market-trigger/target/classes/com/yifulu/market/trigger/ApiRouter.class"
    mvn_cat = root / "market-app/target/test-classes/com/yifulu/market/verification/ApiDocumentationCatalog.class"
    if mvn_router.is_file() and mvn_cat.is_file():
        if min(mvn_router.stat().st_mtime, mvn_cat.stat().st_mtime) >= src_mtime:
            return os.pathsep.join(str(p) for p in maven_entries if p.is_dir())

    if _COMPILED_FALLBACK_CP is not None:
        return _COMPILED_FALLBACK_CP

    tmp_dir = Path(tempfile.mkdtemp(prefix="api-status-oracle-"))
    sources = [
        str(p)
        for p in sorted(root.glob("market-*/src/main/java/**/*.java"))
        if "/app/spring/" not in p.as_posix() and "/infrastructure/mybatis/" not in p.as_posix()
    ] + [str(p) for p in sorted((root / "verification/java").rglob("*.java"))]
    arg_file = tmp_dir / "sources.txt"
    arg_file.write_text("\n".join('"' + s.replace("\\", "/") + '"' for s in sources), encoding="utf-8")
    subprocess.run(
        [
            "javac",
            "-J-Dfile.encoding=UTF-8",
            "-J-Dsun.stdout.encoding=UTF-8",
            "-J-Dsun.stderr.encoding=UTF-8",
            "--release",
            "17",
            "-encoding",
            "UTF-8",
            "-d",
            str(tmp_dir),
            "@" + str(arg_file),
        ],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    _COMPILED_FALLBACK_CP = str(tmp_dir)
    return _COMPILED_FALLBACK_CP


def batch_router_http_status(codes: set[str] | list[str], root: Path = ROOT) -> dict[str, int]:
    """直接调用生产 Java ApiRouter.httpStatus(code) 获取真实 HTTP 状态码映射，消除 Python 侧重复状态映射表。"""
    missing = sorted(c for c in set(codes) if c not in _HTTP_STATUS_CACHE)
    if missing:
        cp = _resolve_status_classpath(root)
        raw = subprocess.check_output(
            [
                "java",
                "-Dfile.encoding=UTF-8",
                "-cp",
                cp,
                "com.yifulu.market.verification.ApiDocumentationCatalog",
                *missing,
            ],
            cwd=root,
            text=True,
            encoding="utf-8",
        )
        for line in raw.splitlines():
            if "=" in line:
                k, v = line.strip().split("=", 1)
                _HTTP_STATUS_CACHE[k] = int(v)
    return {c: _HTTP_STATUS_CACHE[c] for c in codes}


def router_http_status(code: str, root: Path = ROOT) -> int:
    return batch_router_http_status([code], root)[code]


def _strip_java_comments(src: str) -> str:
    pattern = re.compile(r'"(?:\\.|[^"\\])*"|//[^\n]*|/\*[\s\S]*?\*/')
    return pattern.sub(lambda m: m.group(0) if m.group(0).startswith('"') else " ", src)


def _iter_java_calls(clean_src: str, fn_pattern: str):
    for m in re.finditer(fn_pattern + r"\s*\(", clean_src):
        start = m.end()
        depth = 1
        i = start
        args: list[str] = []
        arg_start = start
        in_str = False
        esc = False
        while i < len(clean_src) and depth > 0:
            ch = clean_src[i]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            else:
                if ch == '"':
                    in_str = True
                elif ch in "([{":
                    depth += 1
                elif ch in ")]}":
                    depth -= 1
                    if depth == 0:
                        args.append(clean_src[arg_start:i].strip())
                        break
                elif ch == "," and depth == 1:
                    args.append(clean_src[arg_start:i].strip())
                    arg_start = i + 1
            i += 1
        if depth == 0:
            yield args


ERROR_ENUM_REF_RE = re.compile(r"\b([A-Z][A-Za-z0-9_]*ErrorCode)\s*\.\s*([A-Z][A-Z0-9_]+)\b")


def collect_error_code_enum_map(root: Path = ROOT) -> dict[tuple[str, str], str]:
    """解析所有 implements ErrorCode 的枚举常量 -> 对外字符串错误码映射，支持常量名直映与显式字符串构造。"""
    enum_map: dict[tuple[str, str], str] = {}
    enum_decl_re = re.compile(r"\benum\s+([A-Z][A-Za-z0-9_]*)\s+implements\s+[^{]*\bErrorCode\b[^{]*\{")
    const_re = re.compile(r"\b([A-Z][A-Z0-9_]+)\s*(?:\(([^)]*)\))?")
    for jf in sorted(root.glob("market-*/src/main/java/**/*.java")):
        clean = _strip_java_comments(jf.read_text(encoding="utf-8"))
        for m in enum_decl_re.finditer(clean):
            enum_name = m.group(1)
            body_start = m.end()
            # Enum constants end at the first top-level `;` or closing `}`
            depth = 0
            in_str = False
            esc = False
            end_idx = len(clean)
            for idx in range(body_start, len(clean)):
                ch = clean[idx]
                if in_str:
                    if esc:
                        esc = False
                    elif ch == "\\":
                        esc = True
                    elif ch == '"':
                        in_str = False
                else:
                    if ch == '"':
                        in_str = True
                    elif ch in "({[":
                        depth += 1
                    elif ch in ")}]":
                        if depth == 0 and ch == "}":
                            end_idx = idx
                            break
                        depth = max(0, depth - 1)
                    elif ch == ";" and depth == 0:
                        end_idx = idx
                        break
            const_section = clean[body_start:end_idx]
            # Split top-level comma-separated enum constants
            entries: list[str] = []
            cur_start = 0
            d2 = 0
            s2 = False
            e2 = False
            for idx, ch in enumerate(const_section):
                if s2:
                    if e2:
                        e2 = False
                    elif ch == "\\":
                        e2 = True
                    elif ch == '"':
                        s2 = False
                else:
                    if ch == '"':
                        s2 = True
                    elif ch in "({[":
                        d2 += 1
                    elif ch in ")}]":
                        d2 = max(0, d2 - 1)
                    elif ch == "," and d2 == 0:
                        entries.append(const_section[cur_start:idx].strip())
                        cur_start = idx + 1
            tail = const_section[cur_start:].strip()
            if tail:
                entries.append(tail)
            for entry in entries:
                cm = const_re.match(entry)
                if not cm:
                    continue
                cname = cm.group(1)
                cargs = (cm.group(2) or "").strip()
                explicit_str = re.match(r'^"([A-Za-z0-9_.-]+)"', cargs)
                wire_code = explicit_str.group(1) if explicit_str else cname
                enum_map[(enum_name, cname)] = wire_code
    return enum_map


def _extract_codes_from_expr(
    expr: str, enum_map: dict[tuple[str, str], str] | None = None
) -> set[str]:
    """从异常/require 表达式提取错误码，兼容旧字符串字面量与新 *ErrorCode.CONST 引用，并忽略三元运算符条件分支中的普通状态常量。"""
    s = expr.strip()
    if not s:
        return set()
    depth = 0
    in_str = False
    esc = False
    q_idx = -1
    c_idx = -1
    for idx, ch in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        else:
            if ch == '"':
                in_str = True
            elif ch in "([{":
                depth += 1
            elif ch in ")]}":
                depth -= 1
            elif depth == 0 and ch == "?" and q_idx == -1:
                q_idx = idx
            elif depth == 0 and ch == ":" and q_idx != -1 and c_idx == -1:
                c_idx = idx
    if q_idx != -1 and c_idx != -1:
        return _extract_codes_from_expr(s[q_idx + 1 : c_idx], enum_map) | _extract_codes_from_expr(
            s[c_idx + 1 :], enum_map
        )
    # Ignore dynamic prefix concatenations like "UNKNOWN_FIELD_" + key or "WECHAT_HTTP_" + status
    if re.match(r'^"[A-Z][A-Z0-9_]*_"\s*\+', s):
        return set()
    out: set[str] = set(STRING_LITERAL_RE.findall(s))
    for enum_name, const_name in ERROR_ENUM_REF_RE.findall(s):
        if enum_map and (enum_name, const_name) in enum_map:
            out.add(enum_map[(enum_name, const_name)])
        else:
            out.add(const_name)
    return out


def _extract_error_codes_from_java(
    clean: str,
    rel_path: str = "",
    allow_require: bool = True,
    enum_map: dict[tuple[str, str], str] | None = None,
) -> set[str]:
    codes: set[str] = set()
    for args in _iter_java_calls(clean, r"\bnew\s+BusinessException"):
        if len(args) == 1:
            codes |= _extract_codes_from_expr(args[0], enum_map)
    if "extends BusinessException" in clean:
        for args in _iter_java_calls(clean, r"\bsuper"):
            if len(args) == 1:
                codes |= _extract_codes_from_expr(args[0], enum_map)
    if allow_require:
        for args in _iter_java_calls(clean, r"(?:BusinessException\s*\.\s*)?\brequire"):
            if len(args) == 2:
                codes |= _extract_codes_from_expr(args[1], enum_map)
    for args in _iter_java_calls(clean, r"\bChecks\s*\.\s*text"):
        if len(args) == 3:
            m = re.fullmatch(r'"([A-Z0-9_]+)"', args[1])
            if m:
                codes.add("INVALID_" + m.group(1))
            else:
                codes |= _extract_codes_from_expr(args[1], enum_map)
    for args in _iter_java_calls(clean, r"\bChecks\s*\.\s*notNull"):
        if len(args) == 2:
            m = re.fullmatch(r'"([A-Z0-9_]+)"', args[1])
            if m:
                codes.add("MISSING_" + m.group(1))
            else:
                codes |= _extract_codes_from_expr(args[1], enum_map)
    if "implements CodedEnum" in clean:
        for m in re.finditer(r'invalidCode\s*\(\s*\)\s*\{\s*return\s*"([A-Z][A-Z0-9_]+)"\s*;', clean):
            codes.add(m.group(1))
        for m in re.finditer(
            r"(?:invalidError|invalidCode)\s*\(\s*\)\s*\{\s*return\s*([A-Z][A-Za-z0-9_]*ErrorCode\s*\.\s*[A-Z][A-Z0-9_]+)(?:\s*\.\s*code\s*\(\s*\))?\s*;",
            clean,
        ):
            codes |= _extract_codes_from_expr(m.group(1), enum_map)
    if rel_path.endswith("/ApiRouter.java"):
        for args in _iter_java_calls(clean, r"\bearlyError"):
            if len(args) == 8:
                codes |= _extract_codes_from_expr(args[6], enum_map)
        for args in _iter_java_calls(clean, r"\berror"):
            if len(args) == 3:
                codes |= _extract_codes_from_expr(args[1], enum_map)
    if "constraintConflict(" in clean:
        for args in _iter_java_calls(clean, r"\bconstraintConflict"):
            if len(args) >= 1:
                codes |= _extract_codes_from_expr(args[0], enum_map)
    if re.search(r"\.\s*claim\s*\(", clean):
        codes.add("UNIQUE_CLAIM_CONFLICT")
    return codes


def collect_source_error_codes(root: Path = ROOT) -> set[str]:
    """仅从真实异常/校验/错误响应构造调用点提取业务错误码，绝不将普通大写状态常量误判为错误码。"""
    enum_map = collect_error_code_enum_map(root)
    codes: set[str] = set()
    for java_file in root.rglob("*.java"):
        rel = java_file.relative_to(root).as_posix()
        if "/src/main/java/" not in f"/{rel}":
            continue
        clean = _strip_java_comments(java_file.read_text(encoding="utf-8"))
        has_bex = "BusinessException" in clean or "ErrorCode" in clean
        codes |= _extract_error_codes_from_java(clean, rel, allow_require=has_bex, enum_map=enum_map)
    return codes


def _parse_java_methods(clean: str) -> dict[str, list[str]]:
    methods: dict[str, list[str]] = {}
    n = len(clean)
    header_re = re.compile(
        r"\b([A-Za-z0-9_<>,?\[\]\.]+)\s+([a-z][A-Za-z0-9_]*)\s*\([^;{}]*\)\s*(?:throws\s+[^{]+)?\{"
    )
    skip_names = {"if", "for", "while", "switch", "catch", "try", "return", "new", "throw"}
    for m in header_re.finditer(clean):
        ret, mname = m.group(1), m.group(2)
        if mname in skip_names or ret in {"else", "return", "throw", "new"}:
            continue
        j = m.end() - 1
        depth = 0
        in_s = False
        es = False
        while j < n:
            c = clean[j]
            if in_s:
                if es:
                    es = False
                elif c == "\\":
                    es = True
                elif c == '"':
                    in_s = False
            else:
                if c == '"':
                    in_s = True
                elif c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                    if depth == 0:
                        methods.setdefault(mname, []).append(clean[m.start() : j + 1])
                        break
            j += 1
    return methods


def collect_operation_error_codes(root: Path = ROOT) -> dict[str, set[str]]:
    """按每个 HTTP 操作在 *CommandRegistry 与 ApiRouter 中的真实 Java 调用链解析可达错误码集合。"""
    enum_map = collect_error_code_enum_map(root)
    classes: dict[str, tuple[str, str, bool]] = {}
    class_methods: dict[str, dict[str, list[str]]] = {}
    iface_impls: dict[str, set[str]] = {}

    for jf in root.rglob("*.java"):
        rel = jf.relative_to(root).as_posix()
        if "/src/main/java/" not in f"/{rel}":
            continue
        clean = _strip_java_comments(jf.read_text(encoding="utf-8"))
        has_bex = "BusinessException" in clean or "ErrorCode" in clean
        classes[jf.stem] = (rel, clean, has_bex)
        class_methods[jf.stem] = _parse_java_methods(clean)
        for impl_match in re.finditer(r"\bclass\s+([A-Za-z0-9_]+)[^{]*?\bimplements\s+([^{]+)\{", clean):
            impl_cls = impl_match.group(1)
            for iface in re.findall(r"\b([A-Z][A-Za-z0-9_]*)\b", impl_match.group(2)):
                iface_impls.setdefault(iface, set()).add(impl_cls)

    codec_codes = _extract_error_codes_from_java(classes["RecordJsonCodec"][1], classes["RecordJsonCodec"][0], True, enum_map)
    checks_codes = _extract_error_codes_from_java(classes["Checks"][1], classes["Checks"][0], True, enum_map)
    support_codes = _extract_error_codes_from_java(classes["CaseSupport"][1], classes["CaseSupport"][0], True, enum_map)

    # Pre-compute per-class type tables and per-method edges/codes once so BFS is pure O(V+E)
    # instead of re-scanning entire class sources on every visited method.
    class_vtypes: dict[str, dict[str, str]] = {}
    class_used_targets: dict[str, list[str]] = {}
    for cname, (_rel, cls_clean, _has_bex) in classes.items():
        vtypes = {v: t for t, v in re.findall(r"\b([A-Z][A-Za-z0-9_]*)\s+([a-z][A-Za-z0-9_]*)\b", cls_clean)}
        for port_t, port_v in re.findall(
            r"Function\s*<\s*Repository\s*,\s*([A-Z][A-Za-z0-9_]*)\s*>\s+([a-z][A-Za-z0-9_]*)",
            cls_clean,
        ):
            vtypes[port_v] = port_t
        class_vtypes[cname] = vtypes
        used_targets: list[str] = []
        seen_ut: set[str] = set()
        for ut in set(re.findall(r"\b([A-Z][A-Za-z0-9_]*)\b", cls_clean)):
            for target_ut in (ut, *iface_impls.get(ut, ())):
                if target_ut not in seen_ut and target_ut in class_methods:
                    seen_ut.add(target_ut)
                    used_targets.append(target_ut)
        class_used_targets[cname] = used_targets

    method_analysis_cache: dict[tuple[str, str], tuple[set[str], list[tuple[str, str]]]] = {}

    def analyze_method(target_cls: str, meth: str) -> tuple[set[str], list[tuple[str, str]]]:
        key = (target_cls, meth)
        cached = method_analysis_cache.get(key)
        if cached is not None:
            return cached
        direct_codes: set[str] = set()
        edges: list[tuple[str, str]] = []
        bodies = class_methods.get(target_cls, {}).get(meth, [])
        own_methods = class_methods.get(target_cls, {})
        base_vtypes = class_vtypes.get(target_cls)
        used_targets = class_used_targets.get(target_cls, ())
        for b in bodies:
            direct_codes |= _extract_error_codes_from_java(b, allow_require=True, enum_map=enum_map)
            for hm in re.findall(r"(?<!\.)\b([a-z][A-Za-z0-9_]*)\s*\(", b):
                if hm in own_methods:
                    edges.append((target_cls, hm))
            if base_vtypes is not None:
                local_vtypes = dict(base_vtypes)
                for local_v, port_v in re.findall(r"\bvar\s+([a-z][A-Za-z0-9_]*)\s*=\s*([a-z][A-Za-z0-9_]*)\.apply\(", b):
                    if port_v in local_vtypes:
                        local_vtypes[local_v] = local_vtypes[port_v]
                for obj, hm in re.findall(r"\b([a-z][A-Za-z0-9_]*)\s*(?:\.|::)\s*([a-z][A-Za-z0-9_]*)\b", b):
                    if obj in local_vtypes:
                        edges.append((local_vtypes[obj], hm))
                called_methods = set(re.findall(r"(?:\.|::)\s*([a-z][A-Za-z0-9_]*)\b", b))
                for target_ut in used_targets:
                    ut_methods = class_methods[target_ut]
                    for cm in called_methods:
                        if cm in ut_methods:
                            edges.append((target_ut, cm))
        result = (direct_codes, edges)
        method_analysis_cache[key] = result
        return result

    def reachable_from(seeds: list[tuple[str, str]], extra_snippets: list[str] | None = None) -> set[str]:
        visited: set[tuple[str, str]] = set()
        queue = list(seeds)
        out: set[str] = set()
        for sn in extra_snippets or ():
            out |= _extract_error_codes_from_java(sn, allow_require=True, enum_map=enum_map)
        while queue:
            cls, meth = queue.pop()
            for target_cls in (cls, *iface_impls.get(cls, ())):
                node = (target_cls, meth)
                if node in visited:
                    continue
                visited.add(node)
                direct_codes, edges = analyze_method(target_cls, meth)
                out |= direct_codes
                for nxt in edges:
                    if nxt not in visited:
                        queue.append(nxt)
        return out

    op_codes: dict[str, set[str]] = {}
    base_cmd_codes = (
        codec_codes
        | checks_codes
        | support_codes
        | {
            "UNAUTHORIZED",
            "ACCOUNT_DISABLED",
            "FORBIDDEN",
            "NOT_FOUND",
            "INVALID_IDEMPOTENCY_KEY",
            "IDEMPOTENCY_CONFLICT",
            "DATABASE_RETRYABLE_CONFLICT",
            "VERSION_CONFLICT",
            "INVALID_REQUEST",
            "REQUEST_TOO_LARGE",
            "INTERNAL_ERROR",
        }
    )
    rate_limited_cmds = {"evidence.upload", "finance.reconcile", "shipment.pickup"}

    cmd_id_http_map: dict[str, str] = {}
    cmd_id_file = root / "market-case/src/main/java/com/yifulu/market/cases/CommandId.java"
    if cmd_id_file.is_file():
        cmd_id_clean = _strip_java_comments(cmd_id_file.read_text(encoding="utf-8"))
        for c_name, http_name in re.findall(r'\b([A-Z][A-Z0-9_]+)\s*\(\s*"([^"]+)"\s*,', cmd_id_clean):
            cmd_id_http_map[c_name] = http_name

    for reg_file in (root / "market-trigger/src/main/java/com/yifulu/market/trigger").glob("*CommandRegistry.java"):
        clean = _strip_java_comments(reg_file.read_text(encoding="utf-8"))
        var_types = {v: t for t, v in re.findall(r"\b([A-Z][A-Za-z0-9_]*)\s+([a-z][A-Za-z0-9_]*)\b", clean)}
        for args in _iter_java_calls(clean, r"\bCommandSpec\s*\.\s*of"):
            m = re.fullmatch(r'"([^"]+)"', args[0].strip())
            if m:
                cmd_name = m.group(1)
            else:
                m_enum = re.fullmatch(r"(?:CommandId\s*\.\s*)?([A-Z][A-Z0-9_]+)", args[0].strip())
                if not m_enum or m_enum.group(1) not in cmd_id_http_map:
                    continue
                cmd_name = cmd_id_http_map[m_enum.group(1)]
            handler_src = " ".join(args[1:])
            seeds: list[tuple[str, str]] = []
            for obj, meth in re.findall(r"\b([a-z][A-Za-z0-9_]*)\s*(?:::|\.)\s*([a-z][A-Za-z0-9_]*)\b", handler_src):
                if obj in var_types:
                    seeds.append((var_types[obj], meth))
            if "CommandRequestMapper::from" in handler_src:
                seeds.append(("CommandRequestMapper", "from"))
            codes = set(base_cmd_codes) | reachable_from(seeds, [handler_src])
            if cmd_name in rate_limited_cmds:
                codes.add("RATE_LIMITED")
            op_codes[f"POST /api/commands/{cmd_name}"] = codes

    # Dedicated 34 routes mapped from ApiRouter.handle
    http_transport_codes = {"INVALID_REQUEST", "REQUEST_TOO_LARGE", "INTERNAL_ERROR"}
    session_auth_codes = http_transport_codes | {"UNAUTHORIZED", "ACCOUNT_DISABLED"}
    dedicated_seeds: dict[str, tuple[set[str], list[tuple[str, str]]]] = {
        "POST /api/auth/register": (
            http_transport_codes | codec_codes | checks_codes | {"RATE_LIMITED"},
            [("IdentityCases", "authorizeRegistration"), ("IdentityCases", "register")],
        ),
        "POST /api/auth/login": (
            http_transport_codes | codec_codes | checks_codes | {"RATE_LIMITED"},
            [("IdentityCases", "login")],
        ),
        "POST /api/auth/wechat": (
            http_transport_codes | codec_codes | checks_codes | {"RATE_LIMITED", "WECHAT_PAY_NOT_CONFIGURED"},
            [("IdentityCases", "wechat")],
        ),
        "POST /api/auth/logout": (
            http_transport_codes | {"UNAUTHORIZED", "RATE_LIMITED"},
            [("IdentityCases", "logout")],
        ),
        "GET /api/me": (session_auth_codes, [("QueryFacade", "me")]),
        "GET /api/health": (http_transport_codes, []),
        "GET /api/categories": (http_transport_codes, [("QueryFacade", "categories")]),
        "GET /api/catalog": (http_transport_codes, [("QueryFacade", "catalog")]),
        "GET /api/catalog/{listingId}": (http_transport_codes | {"NOT_FOUND"}, [("QueryFacade", "detail")]),
        "GET /api/shops/{merchantId}": (http_transport_codes | {"NOT_FOUND"}, [("QueryFacade", "shop")]),
        "GET /api/shops/{merchantId}/logo": (
            http_transport_codes | {"NOT_FOUND"},
            [("EvidenceCases", "publicShopLogoEvidence"), ("EvidenceCases", "readBlob")],
        ),
        "GET /api/media/{listingId}/{evidenceId}": (
            http_transport_codes | {"NOT_FOUND"},
            [("EvidenceCases", "publicProductEvidence"), ("EvidenceCases", "readBlob")],
        ),
        "GET /api/order-media/{orderId}/{evidenceId}": (
            session_auth_codes | {"NOT_FOUND"},
            [("EvidenceCases", "orderProductEvidence"), ("EvidenceCases", "readBlob")],
        ),
        "GET /api/evidence/{id}": (
            session_auth_codes | {"FORBIDDEN", "NOT_FOUND"},
            [("EvidenceCases", "authorizedEvidence"), ("EvidenceCases", "readBlob")],
        ),
        "GET /api/cart": (session_auth_codes, [("QueryFacade", "cartView")]),
        "GET /api/command-receipts": (
            session_auth_codes | checks_codes,
            [("QueryFacade", "commandReceipt"), ("CommandReceiptQueryService", "query")],
        ),
        "GET /api/dashboard": (session_auth_codes, [("QueryFacade", "dashboard")]),
        "GET /api/query": (session_auth_codes, [("QueryFacade", "listForResponse"), ("ReadView", "of")]),
        "GET /api/resources/{view}/{id}": (
            session_auth_codes | {"NOT_FOUND"},
            [("QueryFacade", "resource"), ("ReadView", "of")],
        ),
        "GET /api/reports/supplier-reconciliation": (
            session_auth_codes | {"INVALID_INSTANT"},
            [("QueryFacade", "supplierReconciliation"), ("QueryFacade", "supplierReconciliationCsv")],
        ),
        "POST /api/suppliers/{supplierId}/api-key": (
            session_auth_codes | {"NOT_FOUND"},
            [("SupplierCases", "rotateApiKey")],
        ),
        "POST /api/supplier-api/shipments": (
            http_transport_codes
            | codec_codes
            | checks_codes
            | support_codes
            | {"RATE_LIMITED", "UNAUTHORIZED", "SUPPLIER_DISABLED", "NOT_FOUND", "DATABASE_RETRYABLE_CONFLICT"},
            [("FulfillmentCases", "authenticateSupplierApi"), ("FulfillmentCases", "supplierApiShip")],
        ),
        "GET /api/orders/{orderId}/aftersales-pools": (
            session_auth_codes | {"NOT_FOUND"},
            [("ResourceQueryService", "afterSalesPools")],
        ),
        "GET /api/pickup-code/{shipmentId}": (
            session_auth_codes | {"NOT_FOUND"},
            [("FulfillmentCases", "pickupCode")],
        ),
        "POST /api/pickup-code/lookup": (
            session_auth_codes | codec_codes | checks_codes | {"RATE_LIMITED", "NOT_FOUND"},
            [("FulfillmentCases", "verifyPickupAccessForLookup"), ("FulfillmentCases", "lookupPickupByCode")],
        ),
        "GET /api/shipments/{shipmentId}/tracking": (
            session_auth_codes | {"NOT_FOUND", "LOGISTICS_TRACKING_NOT_CONFIGURED"},
            [("LogisticsQueryCases", "shipmentTracking")],
        ),
        "POST /api/waybills/issue": (
            session_auth_codes | codec_codes | checks_codes | support_codes | {"WAYBILL_NOT_CONFIGURED", "NOT_FOUND"},
            [("LogisticsQueryCases", "issueWaybill")],
        ),
        "POST /api/wechat/prepay": (
            session_auth_codes | codec_codes | {"WECHAT_PAY_NOT_CONFIGURED", "NOT_FOUND"},
            [("WechatPaymentCases", "prepare")],
        ),
        "POST /api/wechat/query": (
            session_auth_codes | codec_codes | {"WECHAT_PAY_NOT_CONFIGURED", "NOT_FOUND"},
            [("WechatPaymentCases", "query")],
        ),
        "POST /api/wechat/close": (
            session_auth_codes | codec_codes | {"WECHAT_PAY_NOT_CONFIGURED", "NOT_FOUND"},
            [("WechatPaymentCases", "close"), ("TradeResponseMapper", "closedOrder")],
        ),
        "POST /api/wechat/notify/{accountKey}": (
            http_transport_codes | {"WECHAT_PAY_NOT_CONFIGURED", "NOT_FOUND"},
            [("WechatPaymentCases", "notification")],
        ),
        "POST /api/wechat/simulator/pay": (
            session_auth_codes | codec_codes | {"WECHAT_PAY_NOT_CONFIGURED", "NOT_FOUND"},
            [("WechatPaymentCases", "simulate")],
        ),
        "POST /api/wechat/refund": (
            session_auth_codes | codec_codes | {"WECHAT_PAY_NOT_CONFIGURED", "NOT_FOUND"},
            [("WechatPaymentCases", "executeRefund")],
        ),
        "POST /api/wechat/refund-abnormal-resolve": (
            session_auth_codes
            | codec_codes
            | checks_codes
            | support_codes
            | {
                "WECHAT_PAY_NOT_CONFIGURED",
                "NOT_FOUND",
                "INVALID_IDEMPOTENCY_KEY",
                "IDEMPOTENCY_CONFLICT",
                "DATABASE_RETRYABLE_CONFLICT",
            },
            [("WechatPaymentCases", "resolveAbnormalRefund")],
        ),
        "POST /api/admin/run-jobs": (
            session_auth_codes,
            [("PlatformMaintenanceCases", "requireAdministrator")],
        ),
        "GET /api/admin/pii-encryption-status": (
            session_auth_codes,
            [("PlatformMaintenanceCases", "encryptionStatus")],
        ),
        "POST /api/admin/reencrypt-pii": (
            session_auth_codes | codec_codes,
            [("PlatformMaintenanceCases", "requireAdministrator"), ("PlatformMaintenanceCases", "reencrypt")],
        ),
    }
    for key, (base_set, seeds) in dedicated_seeds.items():
        op_codes[key] = set(base_set) | reachable_from(seeds)
    return op_codes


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
    operation_codes: dict[str, set[str]] | None = None,
) -> dict[str, Any]:
    api = api_data if api_data is not None else json.loads(OPENAPI.read_text(encoding="utf-8"))
    reg = reg_data if reg_data is not None else json.loads(REGISTRY.read_text(encoding="utf-8"))
    valid_error_codes = source_codes if source_codes is not None else collect_source_error_codes(ROOT)
    op_error_map = operation_codes if operation_codes is not None else collect_operation_error_codes(ROOT)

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
    for sname, sdef in schemas.items():
        assert_oas30_schema_semantics(sdef, f"schema[{sname}]")
        OAS30Validator.check_schema(sdef)

    oas_registry = build_oas30_registry(schemas)
    converted_components = {name: oas30_to_jsonschema(sdef) for name, sdef in schemas.items()}
    verify_oas30_reference_nullability_contracts(schemas, oas_registry)

    # 一次性通过生产 ApiRouter.httpStatus 批量预热全部文档错误码状态映射
    all_doc_codes: set[str] = set()
    for methods in paths.values():
        for op in methods.values():
            for match in ERROR_TABLE_ROW_RE.finditer(op.get("description", "")):
                all_doc_codes.add(match.group(1))
    status_lookup = batch_router_http_status(all_doc_codes, ROOT)

    op_count = 0
    seen_op_ids = set()
    param_count = 0
    example_count = 0
    inline_prop_counter = [0]
    verified_error_rows = 0

    tag_order = {t["name"]: idx for idx, t in enumerate(tags)}
    last_top_idx = -1
    seen_top_order: list[str] = []
    current_folder = ""
    closed_folders: set[str] = set()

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
            top_idx = tag_order[op_tags[0]]
            assert top_idx >= last_top_idx, (
                f"{label}: paths 输出顺序必须按 01～17 一级业务域单调递增，避免 Apifox 导入目录乱序（当前 {op_tags[0]!r} 出现在序号 {last_top_idx + 1:02d} 之后）"
            )
            if top_idx != last_top_idx:
                seen_top_order.append(op_tags[0])
                last_top_idx = top_idx
            if folder != current_folder:
                assert folder not in closed_folders, (
                    f"{label}: 同目录 {folder!r} 在 paths 中被打断分散，会导致 Apifox 导入目录与接口乱序"
                )
                if current_folder:
                    closed_folders.add(current_folder)
                current_folder = folder

            desc = op.get("description", "")
            assert_meaningful_cn(f"{label}.description", desc, min_len=40)
            for required_heading in ("### 鉴权与数据作用域", "### 幂等与重试语义", "### 业务约束与前置条件", "### 响应载荷说明"):
                assert required_heading in desc, f"{label}: description 缺少章节 {required_heading!r}"
            if path.startswith("/api/commands/"):
                assert "Idempotency-Key" in desc and "### 常见业务错误码" in desc, (
                    f"{label}: 写命令描述必须包含 Idempotency-Key 幂等规则与常见业务错误码表"
                )

            assert label in op_error_map, f"{label}: 未建立接口级错误码归属映射"
            allowed_for_op = op_error_map[label]
            for match in ERROR_TABLE_ROW_RE.finditer(desc):
                code_str, documented_http = match.group(1), int(match.group(2))
                assert code_str in valid_error_codes, (
                    f"{label}: 错误码 {code_str!r} 未在生产 Java 错误抛出点中找到（禁止编造或将普通大写状态常量误作错误码）"
                )
                assert code_str in allowed_for_op, (
                    f"{label}: 错误码 {code_str!r} 不属于当前接口真实可达调用链（禁止跨接口误归属错误码）"
                )
                actual_http = status_lookup[code_str]
                assert documented_http == actual_http, (
                    f"{label}: 错误码 {code_str!r} 文档 HTTP 状态码 {documented_http} != 生产 ApiRouter.httpStatus {actual_http}"
                )
                verified_error_rows += 1

            for prm in op.get("parameters") or []:
                param_count += 1
                pname = prm.get("name", "")
                assert_meaningful_cn(f"{label}.param[{pname}]", prm.get("description", ""), field_name=pname, min_len=6)
                if isinstance(prm.get("schema"), dict):
                    assert_oas30_schema_semantics(prm["schema"], f"{label}.param[{pname}].schema")
                    OAS30Validator.check_schema(prm["schema"])
                if "example" in prm and isinstance(prm.get("schema"), dict):
                    validate_example_against_schema(
                        prm["example"],
                        prm["schema"],
                        schemas,
                        f"{label}.param[{pname}].example",
                        converted_components,
                        oas_registry,
                    )

            rb_json = ((op.get("requestBody") or {}).get("content") or {}).get("application/json") or {}
            if isinstance(rb_json.get("schema"), dict):
                assert_oas30_schema_semantics(rb_json["schema"], f"{label}.requestBody.schema")
                OAS30Validator.check_schema(rb_json["schema"])
            if "example" in rb_json:
                example_count += 1
                validate_example_against_schema(
                    rb_json["example"],
                    rb_json["schema"],
                    schemas,
                    f"{label}.requestExample",
                    converted_components,
                    oas_registry,
                )

            responses = op.get("responses") or {}
            assert "default" in responses, f"{label}: 缺少 default 错误响应契约"
            r200_json = ((responses.get("200") or {}).get("content") or {}).get("application/json") or {}
            if r200_json:
                r200_schema = r200_json.get("schema", {})
                assert_oas30_schema_semantics(r200_schema, f"{label}.response200.schema")
                OAS30Validator.check_schema(r200_schema)
                walk_and_verify_properties(r200_schema, f"{label}.response200", inline_prop_counter)
                if "example" in r200_json:
                    example_count += 1
                    validate_example_against_schema(
                        r200_json["example"],
                        r200_schema,
                        schemas,
                        f"{label}.responseExample",
                        converted_components,
                        oas_registry,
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

    assert seen_top_order == [t["name"] for t in tags], (
        f"paths 一级业务域出现顺序必须严格匹配 01～17 tags 顺序: actual={seen_top_order!r}"
    )

    return {
        "operations": op_count,
        "chineseSummaryCoverage": "100%",
        "folderAndTagCoverage": "100%",
        "descriptionCoverage": "100%",
        "orderedByBusinessDomain": True,
        "zeroRefSiblingViolations": True,
        "independentOas30Validation": True,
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
