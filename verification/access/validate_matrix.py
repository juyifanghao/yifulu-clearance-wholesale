#!/usr/bin/env python3
"""权限矩阵静态完整性与源码一致性校验器（加强版）。

校验 spec/access/matrix.yaml 与以下权威源码 100% 对齐：
1. CommandId.java：全部 83 个写命令无遗漏、无多余、httpName 与 receiptAction 精确匹配；
2. PermissionCatalog.java：矩阵内全部权限码与角色常量必须来自受控常量名（零裸字符串），且与作用域前缀匹配；
3. allowedScopes / authType / branches / makerCheckerExcludes 合法枚举与互洽校验；
4. ReadView.java & ReadAccessPolicy.java：全部 29 个读视图无遗漏，精确比对 buildMatrix() 权限集、
   listings/roles/roleBindings hook 权限、BUYER_VIEWS/listScope 的 buyerListAllowed、
   NO_OWNER_FAST_PATH_KINDS、NON_MERCHANT_RESOURCE_KINDS、supplierScopeAllowed 与 platformListRole；
5. docs/api/openapi.json：全部 116 条 OpenAPI 路由全量对齐（80 命令 + 3 专用命令 + 8 专用写 + 19 专用读 + 2 通用查询 + 5 显式豁免认证/回调）；
6. 所有 source 字段引用的源码文件真实存在且行号在文件范围内。
"""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys
from typing import Any
import yaml

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parents[2]
MATRIX_PATH = ROOT / "spec" / "access" / "matrix.yaml"
COMMAND_ID_JAVA = ROOT / "market-case/src/main/java/com/yifulu/market/cases/CommandId.java"
PERMISSION_CATALOG_JAVA = (
    ROOT / "market-domain/src/main/java/com/yifulu/market/domain/identity/service/PermissionCatalog.java"
)
READ_VIEW_JAVA = ROOT / "market-case/src/main/java/com/yifulu/market/cases/ReadView.java"
READ_ACCESS_POLICY_JAVA = ROOT / "market-case/src/main/java/com/yifulu/market/cases/ReadAccessPolicy.java"
COMMAND_RECEIPT_QUERY_JAVA = ROOT / "market-case/src/main/java/com/yifulu/market/cases/CommandReceiptQueryService.java"
DOMAIN_JAVA_ROOT = ROOT / "market-domain/src/main/java"
OPENAPI_JSON = ROOT / "docs/api/openapi.json"

ALLOWED_SCOPES_ENUM = {
    "public",
    "any_authenticated",
    "buyer_self",
    "merchant_owner",
    "merchant_permission",
    "platform_permission",
    "platform_role",
    "supplier_member",
    "supplier_api_key",
}
ALLOWED_AUTH_TYPES = {"PUBLIC", "BEARER_SESSION", "SUPPLIER_API_KEY"}
ALLOWED_MC_EXCLUDES = {"owner", "merchant_member", "requester", "self", "non_owner_self", "platform_path_merchant_member"}
OPENAPI_EXPLICIT_EXCLUSIONS = {
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/logout"),
    ("POST", "/api/auth/register"),
    ("POST", "/api/auth/wechat"),
    ("POST", "/api/wechat/notify/{}"),
}
HTTP_METHODS = {"get", "post", "put", "patch", "delete"}


def normalize_path(raw: str) -> str:
    """去除查询串并把路径参数名统一归一化为 {}，便于跨 OpenAPI 与矩阵精确比对。"""
    base = raw.split("?", 1)[0]
    return re.sub(r"\{[^}]+\}", "{}", base)


def parse_command_ids() -> dict[str, tuple[str | None, str]]:
    text = COMMAND_ID_JAVA.read_text(encoding="utf-8")
    matches = re.findall(r'([A-Z0-9_]+)\s*\(\s*(null|"[^"]+")\s*,\s*"([^"]+)"\s*\)', text)
    return {name: (None if raw_http == "null" else raw_http.strip('"'), receipt) for name, raw_http, receipt in matches}


def parse_permission_catalog() -> dict[str, str]:
    text = PERMISSION_CATALOG_JAVA.read_text(encoding="utf-8")
    return dict(re.findall(r'public static final String ([A-Z0-9_]+)\s*=\s*"([^"]+)";', text))


def parse_read_views() -> dict[str, str]:
    text = READ_VIEW_JAVA.read_text(encoding="utf-8")
    return {
        view: cls
        for _, view, cls in re.findall(r'([A-Z0-9_]+)\s*\(\s*"([^"]+)"\s*,\s*([A-Za-z0-9_]+)\.class\s*\)', text)
    }


def parse_receipt_auth_modes() -> list[str]:
    text = COMMAND_RECEIPT_QUERY_JAVA.read_text(encoding="utf-8")
    m = re.search(r"enum\s+AuthMode\s*\{(.*?)\}", text, re.S)
    if not m:
        raise RuntimeError("无法解析 CommandReceiptQueryService.AuthMode")
    return [tok.strip() for tok in m.group(1).split(",") if tok.strip()]


def parse_aggregate_owner_id_support(java_views: dict[str, str]) -> dict[str, bool]:
    """解析每个 ReadView 对应聚合类是否声明了 ownerId 字段或覆写了 Aggregate.ownerId()。"""
    files = {p.stem: p for p in DOMAIN_JAVA_ROOT.rglob("*.java")}
    support: dict[str, bool] = {}
    for view, cls_name in java_views.items():
        path = files.get(cls_name)
        if not path:
            raise ValueError(f"无法在 market-domain 中找到聚合类 {cls_name}.java（view={view}）")
        src = path.read_text(encoding="utf-8")
        rec = re.search(rf"public\s+record\s+{re.escape(cls_name)}\s*\(([^)]*)\)", src, re.S)
        in_record = bool(rec and re.search(r"\bString\s+ownerId\b", rec.group(1)))
        explicit_method = bool(re.search(r"public\s+String\s+ownerId\s*\(\s*\)", src))
        support[view] = in_record or explicit_method
    return support


def _extract_string_set_const(text: str, const_name: str) -> set[str]:
    m = re.search(rf"{const_name}\s*=\s*Set\.of\(([^;]+?)\);", text, re.S)
    if not m:
        raise ValueError(f"无法在 ReadAccessPolicy.java 中解析常量 {const_name}")
    return set(re.findall(r'"([^"]+)"', m.group(1)))


def parse_read_access_policy() -> dict[str, Any]:
    """完整解析 ReadAccessPolicy.java 的 buildMatrix、集合常量、listScope 与 hook 资源权限。"""
    text = READ_ACCESS_POLICY_JAVA.read_text(encoding="utf-8")
    buyer_blocked = _extract_string_set_const(text, "BUYER_VIEWS")
    no_owner_fast = _extract_string_set_const(text, "NO_OWNER_FAST_PATH_KINDS")
    non_merchant_res = _extract_string_set_const(text, "NON_MERCHANT_RESOURCE_KINDS")

    # 解析 supplier scope 允许的视图集合
    sup_match = re.search(r'"supplier"\.equals\(scope\)\)\s*\{\s*require\(Set\.of\(([^)]+)\)\.contains\(view\)', text, re.S)
    if not sup_match:
        raise ValueError("无法在 ReadAccessPolicy.java 中解析 supplier scope 视图列表")
    supplier_views = set(re.findall(r'"([^"]+)"', sup_match.group(1)))

    # 解析 listScope 中无论 scope 均强制平台权限/角色（不允许 buyer list）的视图
    # merchants / roles / roleBindings / audit / categories / outbox / reconciliation
    list_scope_body = text[text.index("public ListScope listScope(") : text.index("public void authorizeResource(")]
    platform_only_list_views = {"merchants", "roles", "roleBindings", "audit", "categories", "outbox", "reconciliation"}
    for pv in platform_only_list_views:
        if f'view.equals("{pv}")' not in list_scope_body:
            raise ValueError(f"ReadAccessPolicy.listScope 预期包含分支 view.equals(\"{pv}\") 但未找到")

    # 解析 outbox 的 platformListRole
    outbox_role_match = re.search(
        r'view\.equals\("outbox"\)\)\s*\{\s*authorization\.role\(tx,\s*actor,\s*PermissionCatalog\.([A-Z0-9_]+)\)',
        list_scope_body,
        re.S,
    )
    outbox_role = outbox_role_match.group(1) if outbox_role_match else None

    # 解析 listings / roles / roleBindings 在 authorizeResource hook 中的平台资源权限
    hook_body = text[text.index("private boolean hasRoleResourceAccess(") : text.index("private boolean hasMerchantResourceAccess(")]
    role_hook_perms = set(re.findall(r"hasPlatformPermission\([^;]+?PermissionCatalog\.([A-Z0-9_]+)", hook_body))
    listings_block = hook_body[hook_body.index('kind.equals("listings")') : hook_body.index('kind.equals("shipments")')]
    listings_hook_perms = set(re.findall(r"PermissionCatalog\.([A-Z0-9_]+)", listings_block))

    # 解析 buildMatrix()
    start = text.index("private static Map<String, ReadRule> buildMatrix()")
    end = text.index("return Map.copyOf(rules);", start)
    body = text[start:end]
    matrix_rules: dict[str, dict[str, set[str]]] = {}
    pos = 0
    while True:
        match = re.search(r'rules\.put\(\s*"([^"]+)"\s*,', body[pos:])
        if not match:
            break
        view = match.group(1)
        expr_start = pos + match.end()
        depth = 1
        idx = expr_start
        while idx < len(body) and depth > 0:
            if body[idx] == "(":
                depth += 1
            elif body[idx] == ")":
                depth -= 1
            idx += 1
        expr = body[expr_start : idx - 1].strip()
        pos = idx

        set_blocks = re.findall(r"Set\.of\(([^)]*)\)", expr)
        parsed_sets = [set(re.findall(r"PermissionCatalog\.([A-Z0-9_]+)", blk)) for blk in set_blocks]
        if expr.startswith("platformOnly("):
            plat = parsed_sets[0] if parsed_sets else set()
            matrix_rules[view] = {"platformList": plat, "platformResource": plat, "merchant": set()}
        elif expr.startswith("merchantOnly("):
            mer = parsed_sets[0] if parsed_sets else set()
            matrix_rules[view] = {"platformList": set(), "platformResource": set(), "merchant": mer}
        elif expr.startswith("both("):
            plat = parsed_sets[0] if len(parsed_sets) > 0 else set()
            mer = parsed_sets[1] if len(parsed_sets) > 1 else set()
            matrix_rules[view] = {"platformList": plat, "platformResource": plat, "merchant": mer}
        elif expr.startswith("new ReadRule("):
            p_list = parsed_sets[0] if len(parsed_sets) > 0 else set()
            p_res = parsed_sets[1] if len(parsed_sets) > 1 else set()
            mer = parsed_sets[2] if len(parsed_sets) > 2 else set()
            if view == "listings":
                p_res = listings_hook_perms
            elif view in ("roles", "roleBindings"):
                p_res = role_hook_perms
            matrix_rules[view] = {"platformList": p_list, "platformResource": p_res, "merchant": mer}
        else:
            raise ValueError(f"无法解析 ReadAccessPolicy 规则表达式: {view} -> {expr}")

    return {
        "matrix": matrix_rules,
        "buyerBlocked": buyer_blocked | platform_only_list_views,
        "noOwnerFastPath": no_owner_fast,
        "nonMerchantResource": non_merchant_res,
        "supplierViews": supplier_views,
        "outboxRole": outbox_role,
    }


def check_source_ref(source_ref: str, errors: list[str], context: str) -> None:
    if not source_ref or ":" not in source_ref:
        errors.append(f"{context}: 缺少合法 source 路径与行号 ({source_ref!r})")
        return
    rel_path, line_spec = source_ref.rsplit(":", 1)
    file_path = ROOT / rel_path
    if not file_path.is_file():
        errors.append(f"{context}: source 文件不存在 ({rel_path})")
        return
    total_lines = len(file_path.read_text(encoding="utf-8").splitlines())
    for seg in line_spec.split(","):
        nums = [int(x) for x in seg.split("-") if x.strip().isdigit()]
        if not nums:
            errors.append(f"{context}: 无法解析行号片段 ({source_ref})")
            return
        if any(n < 1 or n > total_lines for n in nums):
            errors.append(f"{context}: 行号越界 {nums}（文件共 {total_lines} 行: {rel_path}）")


def _validate_scope_and_perms(
    ctx: str,
    auth_type: str,
    scopes: list[str],
    perms: list[str],
    java_perms: dict[str, str],
    errors: list[str],
    mc_excludes: list[str] | None = None,
) -> None:
    if auth_type not in ALLOWED_AUTH_TYPES:
        errors.append(f"{ctx}: 非法 authType={auth_type!r}")
    if not scopes or not isinstance(scopes, list):
        errors.append(f"{ctx}: allowedScopes 必须为非空列表")
        return
    unknown_scopes = [s for s in scopes if s not in ALLOWED_SCOPES_ENUM]
    if unknown_scopes:
        errors.append(f"{ctx}: 存在未知 allowedScopes={unknown_scopes}")
    if auth_type == "PUBLIC" and scopes != ["public"]:
        errors.append(f"{ctx}: authType=PUBLIC 时 allowedScopes 必须仅为 [public]，实得 {scopes}")
    if auth_type != "PUBLIC" and "public" in scopes:
        errors.append(f"{ctx}: authType={auth_type} 不允许包含 public 作用域")
    if auth_type == "SUPPLIER_API_KEY" and scopes != ["supplier_api_key"]:
        errors.append(f"{ctx}: authType=SUPPLIER_API_KEY 时 allowedScopes 必须仅为 [supplier_api_key]")

    for item in perms:
        if item not in java_perms:
            errors.append(f"{ctx}: 权限/角色常量 '{item}' 不存在于 PermissionCatalog.java（禁止手写裸字符串）")
    if "platform_permission" in scopes and not any(p.startswith("PLATFORM_") for p in perms):
        errors.append(f"{ctx}: allowedScopes 含 platform_permission 但 permissions 未包含任何 PLATFORM_* 常量")
    if "merchant_permission" in scopes and not any(p.startswith("MERCHANT_") for p in perms):
        errors.append(f"{ctx}: allowedScopes 含 merchant_permission 但 permissions 未包含任何 MERCHANT_* 常量")
    if "platform_role" in scopes and not any(p.startswith("ROLE_") for p in perms):
        errors.append(f"{ctx}: allowedScopes 含 platform_role 但 permissions 未包含任何 ROLE_* 常量")
    if mc_excludes:
        bad_ex = [x for x in mc_excludes if x not in ALLOWED_MC_EXCLUDES]
        if bad_ex:
            errors.append(f"{ctx}: 未知 makerCheckerExcludes={bad_ex}")


def _validate_branches_union(ctx: str, entry: dict[str, Any], errors: list[str]) -> None:
    """强约束含 branches 规则的顶层声明必须精确等于各分支并集，防止篡改顶层或分支逃逸。"""
    branches = entry.get("branches")
    if not branches:
        return
    if not isinstance(branches, dict):
        errors.append(f"{ctx}: branches 必须为映射对象")
        return
    top_scopes = set(entry.get("allowedScopes") or [])
    top_perms = set(entry.get("permissions") or [])
    top_mc = bool(entry.get("makerChecker", False))
    top_excludes = set(entry.get("makerCheckerExcludes") or [])

    union_scopes: set[str] = set()
    union_perms: set[str] = set()
    union_excludes: set[str] = set()
    for bname, brule in branches.items():
        if not isinstance(brule, dict):
            errors.append(f"{ctx}.branches[{bname}]: 必须为映射对象")
            continue
        if "allowedScopes" not in brule or "permissions" not in brule:
            errors.append(f"{ctx}.branches[{bname}]: 必须显式声明 allowedScopes 与 permissions 键")
        if top_mc and ("makerCheckerExcludes" not in brule or not isinstance(brule.get("makerCheckerExcludes"), list)):
            errors.append(
                f"{ctx}.branches[{bname}]: makerChecker=true 的规则每个分支必须显式声明 makerCheckerExcludes 列表（无约束请显式写 []）"
            )
        union_scopes |= set(brule.get("allowedScopes") or [])
        union_perms |= set(brule.get("permissions") or [])
        union_excludes |= set(brule.get("makerCheckerExcludes") or [])

    if top_scopes != union_scopes:
        errors.append(
            f"{ctx}: 顶层 allowedScopes 必须精确等于全部分支并集: top={sorted(top_scopes)} branches_union={sorted(union_scopes)}"
        )
    if top_perms != union_perms:
        errors.append(
            f"{ctx}: 顶层 permissions 必须精确等于全部分支并集: top={sorted(top_perms)} branches_union={sorted(union_perms)}"
        )
    if top_excludes != union_excludes:
        errors.append(
            f"{ctx}: 顶层 makerCheckerExcludes 必须精确等于全部分支并集: top={sorted(top_excludes)} branches_union={sorted(union_excludes)}"
        )
    if (top_mc or union_excludes) and top_mc != bool(union_excludes):
        errors.append(
            f"{ctx}: 顶层 makerChecker={top_mc} 与全部分支 makerCheckerExcludes={sorted(union_excludes)} 矛盾"
        )


def validate(matrix_path: Path = MATRIX_PATH) -> tuple[bool, list[str], dict[str, int]]:
    errors: list[str] = []
    doc: dict[str, Any] = yaml.safe_load(matrix_path.read_text(encoding="utf-8"))

    java_cmds = parse_command_ids()
    java_perms = parse_permission_catalog()
    java_views = parse_read_views()
    java_agg_owner = parse_aggregate_owner_id_support(java_views)
    rap = parse_read_access_policy()
    openapi = json.loads(OPENAPI_JSON.read_text(encoding="utf-8"))
    openapi_endpoints: set[tuple[str, str]] = {
        (m.upper(), normalize_path(p))
        for p, ops in openapi["paths"].items()
        if isinstance(ops, dict)
        for m in ops
        if m.lower() in HTTP_METHODS
    }
    openapi_cmd_paths = {p for p in openapi["paths"] if p.startswith("/api/commands/")}

    # 1. 校验 permissionCatalog 声明区
    declared_perms: dict[str, str] = {}
    for group in ("platform", "merchant", "roles"):
        declared_perms.update(doc.get("permissionCatalog", {}).get(group, {}))
    if set(declared_perms.keys()) != set(java_perms.keys()):
        errors.append(
            f"permissionCatalog 与 PermissionCatalog.java 不一致: "
            f"missing={sorted(set(java_perms) - set(declared_perms))}, extra={sorted(set(declared_perms) - set(java_perms))}"
        )
    for const, val in declared_perms.items():
        if java_perms.get(const) != val:
            errors.append(f"permissionCatalog 值不一致: {const} matrix={val!r} java={java_perms.get(const)!r}")

    covered_openapi_endpoints: set[tuple[str, str]] = {("GET", "/api/query"), ("GET", "/api/resources/{}/{}")}

    # 2. 校验 commands（83 条 CommandId）
    matrix_cmds = doc.get("commands", [])
    seen_cmd_ids: set[str] = set()
    matrix_cmd_paths: set[str] = set()
    for entry in matrix_cmds:
        cid = entry.get("id", "")
        if cid in seen_cmd_ids:
            errors.append(f"commands 重复定义: {cid}")
        seen_cmd_ids.add(cid)
        if cid not in java_cmds:
            errors.append(f"commands 多余项（不在 CommandId.java 中）: {cid}")
            continue
        expected_http, expected_receipt = java_cmds[cid]
        if entry.get("httpName") != expected_http:
            errors.append(f"commands[{cid}]: httpName 不一致 matrix={entry.get('httpName')!r} java={expected_http!r}")
        if entry.get("receiptAction") != expected_receipt:
            errors.append(f"commands[{cid}]: receiptAction 不一致 matrix={entry.get('receiptAction')!r} java={expected_receipt!r}")
        method = str(entry.get("method", "")).upper()
        norm_p = normalize_path(entry.get("path", ""))
        ep = (method, norm_p)
        covered_openapi_endpoints.add(ep)
        if ep not in openapi_endpoints:
            errors.append(f"commands[{cid}]: {method} {entry.get('path')!r} 不存在于 docs/api/openapi.json")
        if entry.get("path", "").startswith("/api/commands/"):
            matrix_cmd_paths.add(entry["path"])

        _validate_scope_and_perms(
            f"commands[{cid}]",
            entry.get("authType", ""),
            entry.get("allowedScopes", []),
            entry.get("permissions", []),
            java_perms,
            errors,
            entry.get("makerCheckerExcludes"),
        )
        for bname, brule in (entry.get("branches") or {}).items():
            _validate_scope_and_perms(
                f"commands[{cid}].branches[{bname}]",
                entry.get("authType", ""),
                brule.get("allowedScopes", []),
                brule.get("permissions", []),
                java_perms,
                errors,
                brule.get("makerCheckerExcludes"),
            )
        _validate_branches_union(f"commands[{cid}]", entry, errors)
        if bool(entry.get("makerChecker", False)) != bool(entry.get("makerCheckerExcludes")):
            errors.append(
                f"commands[{cid}]: makerChecker({bool(entry.get('makerChecker', False))}) 与 "
                f"makerCheckerExcludes({entry.get('makerCheckerExcludes')!r}) 自相矛盾"
            )
        check_source_ref(entry.get("source", ""), errors, f"commands[{cid}]")
        for req_field in ("allowedScopes", "resourceOwnership", "statePreconditions"):
            if not entry.get(req_field):
                errors.append(f"commands[{cid}]: 缺少必填字段 {req_field}")

    missing_cmds = sorted(set(java_cmds) - seen_cmd_ids)
    if missing_cmds:
        errors.append(f"commands 遗漏 CommandId: {missing_cmds}")
    if matrix_cmd_paths != openapi_cmd_paths:
        errors.append(
            f"/api/commands/* 路由与 OpenAPI 不一致: "
            f"missing={sorted(openapi_cmd_paths - matrix_cmd_paths)}, extra={sorted(matrix_cmd_paths - openapi_cmd_paths)}"
        )

    # 3. 校验 dedicatedWrites
    for entry in doc.get("dedicatedWrites", []):
        wid = entry.get("id", "<unknown>")
        method = str(entry.get("method", "")).upper()
        norm_p = normalize_path(entry.get("path", ""))
        ep = (method, norm_p)
        covered_openapi_endpoints.add(ep)
        if ep not in openapi_endpoints:
            errors.append(f"dedicatedWrites[{wid}]: {method} {entry.get('path')!r} 不存在于 docs/api/openapi.json")
        _validate_scope_and_perms(
            f"dedicatedWrites[{wid}]",
            entry.get("authType", ""),
            entry.get("allowedScopes", []),
            entry.get("permissions", []),
            java_perms,
            errors,
            entry.get("makerCheckerExcludes"),
        )
        for bname, brule in (entry.get("branches") or {}).items():
            _validate_scope_and_perms(
                f"dedicatedWrites[{wid}].branches[{bname}]",
                entry.get("authType", ""),
                brule.get("allowedScopes", []),
                brule.get("permissions", []),
                java_perms,
                errors,
                brule.get("makerCheckerExcludes"),
            )
        _validate_branches_union(f"dedicatedWrites[{wid}]", entry, errors)
        if bool(entry.get("makerChecker", False)) != bool(entry.get("makerCheckerExcludes")):
            errors.append(
                f"dedicatedWrites[{wid}]: makerChecker({bool(entry.get('makerChecker', False))}) 与 "
                f"makerCheckerExcludes({entry.get('makerCheckerExcludes')!r}) 自相矛盾"
            )
        check_source_ref(entry.get("source", ""), errors, f"dedicatedWrites[{wid}]")

    # 4. 校验 readViews 与 ReadAccessPolicy.java 全字段精确对齐
    matrix_views = doc.get("readViews", [])
    seen_views: set[str] = set()
    for entry in matrix_views:
        v = entry.get("view", "")
        if v in seen_views:
            errors.append(f"readViews 重复定义: {v}")
        seen_views.add(v)
        if v not in java_views:
            errors.append(f"readViews 多余项（不在 ReadView.java 中）: {v}")
            continue
        if entry.get("aggregate") != java_views[v]:
            errors.append(f"readViews[{v}]: aggregate 不一致 matrix={entry.get('aggregate')} java={java_views[v]}")
        p_list = entry.get("platformListPermissions", [])
        p_res = entry.get("platformResourcePermissions", [])
        m_perms = entry.get("merchantPermissions", [])
        for p in p_list + p_res:
            if p not in java_perms or not p.startswith("PLATFORM_"):
                errors.append(f"readViews[{v}]: 平台权限 '{p}' 必须为 PermissionCatalog.PLATFORM_* 常量")
        for p in m_perms:
            if p not in java_perms or not p.startswith("MERCHANT_"):
                errors.append(f"readViews[{v}]: 商家权限 '{p}' 必须为 PermissionCatalog.MERCHANT_* 常量")
        if entry.get("platformListRole"):
            role_c = entry["platformListRole"]
            if role_c not in java_perms or not role_c.startswith("ROLE_"):
                errors.append(f"readViews[{v}].platformListRole '{role_c}' 必须为 PermissionCatalog.ROLE_* 常量")
        check_source_ref(entry.get("source", ""), errors, f"readViews[{v}]")

        # 精确比对 ReadAccessPolicy 权限与 4 个布尔标志 + platformListRole
        java_rule = rap["matrix"].get(v)
        if not java_rule:
            errors.append(f"readViews[{v}]: ReadAccessPolicy.buildMatrix() 缺失该视图")
        else:
            if set(p_list) != java_rule["platformList"]:
                errors.append(f"readViews[{v}].platformListPermissions 不一致: matrix={sorted(p_list)} java={sorted(java_rule['platformList'])}")
            if set(p_res) != java_rule["platformResource"]:
                errors.append(f"readViews[{v}].platformResourcePermissions 不一致: matrix={sorted(p_res)} java={sorted(java_rule['platformResource'])}")
            if set(m_perms) != java_rule["merchant"]:
                errors.append(f"readViews[{v}].merchantPermissions 不一致: matrix={sorted(m_perms)} java={sorted(java_rule['merchant'])}")

        expected_buyer_list = v not in rap["buyerBlocked"]
        if entry.get("buyerListAllowed") is not expected_buyer_list:
            errors.append(f"readViews[{v}].buyerListAllowed 不一致: matrix={entry.get('buyerListAllowed')} java={expected_buyer_list}")
        expected_owner_fast = v not in rap["noOwnerFastPath"]
        if entry.get("ownerFastPathResource") is not expected_owner_fast:
            errors.append(f"readViews[{v}].ownerFastPathResource 不一致: matrix={entry.get('ownerFastPathResource')} java={expected_owner_fast}")
        expected_agg_owner = java_agg_owner[v]
        if entry.get("aggregateHasOwnerId") is not expected_agg_owner:
            errors.append(f"readViews[{v}].aggregateHasOwnerId 不一致: matrix={entry.get('aggregateHasOwnerId')} java={expected_agg_owner}")
        expected_effective_fast = expected_owner_fast and expected_agg_owner
        if entry.get("effectiveOwnerFastPath") is not expected_effective_fast:
            errors.append(
                f"readViews[{v}].effectiveOwnerFastPath 不一致: matrix={entry.get('effectiveOwnerFastPath')} java={expected_effective_fast}"
            )
        expected_mer_blocked = v in rap["nonMerchantResource"]
        if entry.get("merchantResourceBlocked") is not expected_mer_blocked:
            errors.append(f"readViews[{v}].merchantResourceBlocked 不一致: matrix={entry.get('merchantResourceBlocked')} java={expected_mer_blocked}")
        expected_sup_allowed = v in rap["supplierViews"]
        if entry.get("supplierScopeAllowed") is not expected_sup_allowed:
            errors.append(f"readViews[{v}].supplierScopeAllowed 不一致: matrix={entry.get('supplierScopeAllowed')} java={expected_sup_allowed}")
        expected_role = rap["outboxRole"] if v == "outbox" else None
        if entry.get("platformListRole") != expected_role:
            errors.append(f"readViews[{v}].platformListRole 不一致: matrix={entry.get('platformListRole')} java={expected_role}")

    missing_views = sorted(set(java_views) - seen_views)
    if missing_views:
        errors.append(f"readViews 遗漏 ReadView: {missing_views}")

    # 5. 校验 dedicatedReads
    for entry in doc.get("dedicatedReads", []):
        rid = entry.get("id", "<unknown>")
        method = str(entry.get("method", "")).upper()
        norm_p = normalize_path(entry.get("path", ""))
        ep = (method, norm_p)
        covered_openapi_endpoints.add(ep)
        if ep not in openapi_endpoints:
            errors.append(f"dedicatedReads[{rid}]: {method} {entry.get('path')!r} 不存在于 docs/api/openapi.json")
        _validate_scope_and_perms(
            f"dedicatedReads[{rid}]",
            entry.get("authType", ""),
            entry.get("allowedScopes", []),
            entry.get("permissions", []),
            java_perms,
            errors,
        )
        for bname, brule in (entry.get("branches") or {}).items():
            _validate_scope_and_perms(
                f"dedicatedReads[{rid}].branches[{bname}]",
                entry.get("authType", ""),
                brule.get("allowedScopes", []),
                brule.get("permissions", []),
                java_perms,
                errors,
                brule.get("makerCheckerExcludes"),
            )
        _validate_branches_union(f"dedicatedReads[{rid}]", entry, errors)
        if rid == "GET_COMMAND_RECEIPTS":
            java_auth_modes = parse_receipt_auth_modes()
            matrix_auth_modes = list(entry.get("authModes") or [])
            if set(matrix_auth_modes) != set(java_auth_modes) or len(matrix_auth_modes) != len(java_auth_modes):
                errors.append(
                    f"dedicatedReads[GET_COMMAND_RECEIPTS].authModes 与 CommandReceiptQueryService.AuthMode 不一致: "
                    f"matrix={matrix_auth_modes} java={java_auth_modes}"
                )
        check_source_ref(entry.get("source", ""), errors, f"dedicatedReads[{rid}]")

    # 6. OpenAPI 全量双向闭环检查（精确比对 (HTTP method, normalized path) 二元组）
    uncovered = sorted(openapi_endpoints - covered_openapi_endpoints - OPENAPI_EXPLICIT_EXCLUSIONS)
    if uncovered:
        errors.append(f"docs/api/openapi.json 存在未纳入矩阵且未显式豁免的接口: {uncovered}")

    stats = {
        "commands": len(matrix_cmds),
        "dedicatedWrites": len(doc.get("dedicatedWrites", [])),
        "readViews": len(matrix_views),
        "dedicatedReads": len(doc.get("dedicatedReads", [])),
        "permissionConstants": len(declared_perms),
        "openapiPathsVerified": len(openapi_endpoints),
    }
    return len(errors) == 0, errors, stats


def main() -> int:
    ok, errors, stats = validate()
    print("权限矩阵静态校验摘要：", json.dumps(stats, ensure_ascii=False))
    if not ok:
        print(f"FAIL: 发现 {len(errors)} 项不一致：", file=sys.stderr)
        for err in errors:
            print("  -", err, file=sys.stderr)
        return 1
    print("PASS: spec/access/matrix.yaml 与 CommandId / PermissionCatalog / ReadView / ReadAccessPolicy / OpenAPI 完全一致。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
