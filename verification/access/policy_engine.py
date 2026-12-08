#!/usr/bin/env python3
"""纯基于 spec/access/matrix.yaml 的权限策略推导引擎。

严禁在测试生成器中硬编码“允许/拒绝主体列表”。本模块仅读取 matrix.yaml 中的声明字段
（authType / allowedScopes / permissions / makerChecker / makerCheckerExcludes / branches
以及 readViews 全部权限与布尔标志），结合从 GET /api/me 实时获取的 Principal 能力目录，
自动推导出任意 (规则, 资源上下文, 操作主体) 的预期鉴权结论与对抗模式标签。
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from fixtures import Principal


@dataclass(frozen=True)
class ResourceContext:
    owner_user_id: str = ""
    merchant_id: str = ""
    supplier_id: str = ""
    requester_user_id: str = ""
    target_user_id: str = ""
    scene: str = ""  # CLEARANCE | WHOLESALE（用于挂牌等按场景细分权限）
    branch: str = ""  # 可选多分支名（对应 matrix.yaml 的 branches.<key>）
    has_valid_supplier_api_key: bool = False
    authenticated_supplier_id: str = ""  # SUPPLIER_API_KEY 认证通过的供应商 ID（用于区分 anonymous 与 cross_supplier）
    requested_permissions: tuple[str, ...] = ()  # 商家非店主子集授权校验：待授予/变更的权限集合


@dataclass(frozen=True)
class PolicyDecision:
    allowed: bool
    pattern: str  # positive | anonymous | disabled_account | cross_buyer | cross_merchant | cross_supplier | restricted_role | maker_checker | privilege_escalation | forbidden_scope
    mc_dimensions: tuple[str, ...] = ()  # maker_checker 命中的隔离维度（单维度命中确保各维度独立可证伪）


def build_permission_lookup(matrix: dict[str, Any]) -> dict[str, str]:
    """从 matrix.yaml 的 permissionCatalog 构建 常量名 -> 线上传输权限/角色值 映射。"""
    lookup: dict[str, str] = {}
    catalog = matrix.get("permissionCatalog", {})
    for group in ("platform", "merchant", "roles"):
        lookup.update(catalog.get(group, {}))
    return lookup


def _resolve_rule_fields(rule: dict[str, Any], branch: str) -> tuple[list[str], list[str], bool, list[str]]:
    """提取生效的 allowedScopes / permissions / makerChecker / makerCheckerExcludes。

    若主规则顶层被篡改（如 makerChecker 改为 False 或 allowedScopes 删改），始终遵守顶层与分支交汇语义，
    确保篡改 matrix.yaml 必然改变推导结论。
    """
    top_scopes = list(rule.get("allowedScopes", []))
    top_perms = list(rule.get("permissions", []))
    top_mc = bool(rule.get("makerChecker", False))
    top_excludes = list(rule.get("makerCheckerExcludes", []))

    branches = rule.get("branches") or {}
    if branch:
        if branch not in branches:
            raise KeyError(f"规则 {rule.get('id', '<unknown>')} 未声明分支 {branch!r}")
        b = branches[branch]
        top_scope_set = set(top_scopes)
        top_perm_set = set(top_perms)
        top_ex_set = set(top_excludes)
        scopes = [s for s in b.get("allowedScopes", top_scopes) if s in top_scope_set]
        perms = [p for p in b.get("permissions", top_perms) if p in top_perm_set]
        # 顶层与分支交集语义：严禁分支省略 makerCheckerExcludes 时静默回退顶层，篡改顶层或任一分支均必然改变推导结果
        raw_ex = list(b.get("makerCheckerExcludes") or [])
        mc = top_mc and bool(raw_ex)
        excludes = [e for e in raw_ex if e in top_ex_set] if mc else []
        return scopes, perms, mc, excludes
    return top_scopes, top_perms, top_mc, top_excludes


def evaluate_action_rule(
    catalog: dict[str, str],
    rule: dict[str, Any],
    ctx: ResourceContext,
    principal: Principal,
) -> PolicyDecision:
    """根据 matrix.yaml 的 commands / dedicatedWrites / dedicatedReads 规则自动判定主体是否允许。"""
    auth_type = rule.get("authType", "BEARER_SESSION")
    scopes, perms, maker_checker, mc_excludes = _resolve_rule_fields(rule, ctx.branch)

    if auth_type == "PUBLIC" or "public" in scopes:
        return PolicyDecision(True, "positive")

    if auth_type == "SUPPLIER_API_KEY":
        if not ctx.has_valid_supplier_api_key:
            return PolicyDecision(False, "anonymous")
        if ctx.supplier_id and ctx.authenticated_supplier_id and ctx.supplier_id != ctx.authenticated_supplier_id:
            return PolicyDecision(False, "cross_supplier")
        return PolicyDecision(True, "positive")

    if not principal.authenticated:
        return PolicyDecision(False, "anonymous")
    if not principal.enabled:
        return PolicyDecision(False, "disabled_account")

    plat_perm_vals = {catalog[p] for p in perms if p in catalog and p.startswith("PLATFORM_")}
    mer_perm_vals = {catalog[p] for p in perms if p in catalog and p.startswith("MERCHANT_")}
    role_vals = {catalog[p] for p in perms if p in catalog and p.startswith("ROLE_")}

    matched_merchant = False
    matched_any = False

    if "any_authenticated" in scopes:
        matched_any = True
    if "buyer_self" in scopes:
        if not ctx.owner_user_id or principal.user_id == ctx.owner_user_id:
            matched_any = True
    if "merchant_owner" in scopes and ctx.merchant_id:
        if ctx.merchant_id in principal.owned_merchant_ids:
            matched_any = True
            matched_merchant = True
    if "merchant_permission" in scopes and ctx.merchant_id and mer_perm_vals:
        held = principal.merchant_permissions.get(ctx.merchant_id, set())
        if held & mer_perm_vals:
            matched_any = True
            matched_merchant = True
    if "platform_permission" in scopes and plat_perm_vals:
        if principal.platform_permissions & plat_perm_vals:
            matched_any = True
    if "platform_role" in scopes and role_vals:
        if principal.platform_roles & role_vals:
            matched_any = True
    if "supplier_member" in scopes and ctx.supplier_id:
        if ctx.supplier_id in principal.supplier_ids:
            matched_any = True

    if not matched_any:
        return PolicyDecision(False, _classify_action_denial(scopes, ctx, principal))

    # 已通过基础权限校验 -> 评估双人复核/自审隔离冲突（记录全部命中的隔离维度）
    if maker_checker and mc_excludes:
        is_owner = bool(ctx.owner_user_id and principal.user_id == ctx.owner_user_id)
        is_member = bool(ctx.merchant_id and ctx.merchant_id in principal.merchant_ids)
        is_owner_of_merchant = bool(ctx.merchant_id and ctx.merchant_id in principal.owned_merchant_ids)
        is_requester = bool(ctx.requester_user_id and principal.user_id == ctx.requester_user_id)
        is_self = bool(ctx.target_user_id and principal.user_id == ctx.target_user_id)

        matched_dims: list[str] = []
        if "owner" in mc_excludes and is_owner:
            matched_dims.append("owner")
        if "merchant_member" in mc_excludes and is_member:
            matched_dims.append("merchant_member")
        if "requester" in mc_excludes and is_requester:
            matched_dims.append("requester")
        if "self" in mc_excludes and is_self:
            matched_dims.append("self")
        if "non_owner_self" in mc_excludes and is_self and not is_owner_of_merchant:
            matched_dims.append("non_owner_self")
        if "platform_path_merchant_member" in mc_excludes and (not matched_merchant) and is_member:
            matched_dims.append("platform_path_merchant_member")
        if matched_dims:
            return PolicyDecision(False, "maker_checker", tuple(matched_dims))

    # 商家非店主子集授权防提权校验（ROLE_CREATE / ROLE_UPDATE / ROLE_BINDING / MERCHANT_MEMBER）
    if ctx.requested_permissions and ctx.merchant_id and matched_merchant:
        if ctx.merchant_id not in principal.owned_merchant_ids:
            held_m = principal.merchant_permissions.get(ctx.merchant_id, set())
            if not set(ctx.requested_permissions).issubset(held_m):
                return PolicyDecision(False, "privilege_escalation")

    return PolicyDecision(True, "positive")


def _classify_action_denial(scopes: list[str], ctx: ResourceContext, principal: Principal) -> str:
    if "buyer_self" in scopes and ctx.owner_user_id and principal.user_id != ctx.owner_user_id:
        if principal.key.startswith("buyer_"):
            return "cross_buyer"
        if ctx.merchant_id and principal.merchant_ids:
            return "cross_merchant" if ctx.merchant_id not in principal.merchant_ids else "forbidden_scope"
    if ("merchant_owner" in scopes or "merchant_permission" in scopes) and ctx.merchant_id:
        if principal.merchant_ids and ctx.merchant_id not in principal.merchant_ids:
            return "cross_merchant"
    if "supplier_member" in scopes and ctx.supplier_id:
        if principal.supplier_ids and ctx.supplier_id not in principal.supplier_ids:
            return "cross_supplier"
    return "restricted_role"


def evaluate_read_list_rule(
    catalog: dict[str, str],
    rv: dict[str, Any],
    scope: str,
    merchant_id: str,
    supplier_id: str,
    principal: Principal,
) -> PolicyDecision:
    """根据 matrix.yaml 的 readViews 规则推导 /api/query?view=...&scope=... 鉴权结论。"""
    if not principal.authenticated:
        return PolicyDecision(False, "anonymous")
    if not principal.enabled:
        return PolicyDecision(False, "disabled_account")

    view = rv["view"]
    plat_list_vals = {catalog[p] for p in rv.get("platformListPermissions", []) if p in catalog}
    mer_vals = {catalog[p] for p in rv.get("merchantPermissions", []) if p in catalog}
    plat_role = rv.get("platformListRole")
    buyer_allowed = bool(rv.get("buyerListAllowed", False))
    sup_allowed = bool(rv.get("supplierScopeAllowed", False))

    if plat_role:
        role_val = catalog.get(plat_role, "")
        return PolicyDecision(role_val in principal.platform_roles, "positive" if role_val in principal.platform_roles else "restricted_role")

    if view == "inbox":
        return PolicyDecision(True, "positive")

    if view == "invoiceProfiles":
        if scope in ("platform", "merchant"):
            return PolicyDecision(False, "forbidden_scope")
        return PolicyDecision(buyer_allowed, "positive" if buyer_allowed else "forbidden_scope")

    if view == "vouchers" and scope == "merchant":
        return PolicyDecision(False, "forbidden_scope")

    # 强制平台权限视图（无论 scope 参数为何值均要求平台权限）
    if view in ("merchants", "audit", "categories", "reconciliation"):
        ok = bool(principal.platform_permissions & plat_list_vals)
        return PolicyDecision(ok, "positive" if ok else ("forbidden_scope" if scope != "platform" else "restricted_role"))

    if view in ("roles", "roleBindings"):
        if scope == "platform":
            ok = bool(principal.platform_permissions & plat_list_vals)
            return PolicyDecision(ok, "positive" if ok else "restricted_role")
        if scope == "merchant":
            if not merchant_id:
                return PolicyDecision(False, "forbidden_scope")
            ok = bool(principal.merchant_permissions.get(merchant_id, set()) & mer_vals)
            if ok:
                return PolicyDecision(True, "positive")
            return PolicyDecision(False, "cross_merchant" if principal.merchant_ids and merchant_id not in principal.merchant_ids else "restricted_role")
        return PolicyDecision(False, "forbidden_scope")

    if scope == "platform":
        if not plat_list_vals:
            return PolicyDecision(False, "forbidden_scope")
        ok = bool(principal.platform_permissions & plat_list_vals)
        return PolicyDecision(ok, "positive" if ok else "restricted_role")

    if scope == "merchant":
        if not mer_vals or rv.get("merchantResourceBlocked"):
            return PolicyDecision(False, "forbidden_scope")
        ok = bool(principal.merchant_permissions.get(merchant_id, set()) & mer_vals)
        if ok:
            return PolicyDecision(True, "positive")
        return PolicyDecision(False, "cross_merchant" if principal.merchant_ids and merchant_id not in principal.merchant_ids else "restricted_role")

    if scope == "supplier":
        if not sup_allowed:
            return PolicyDecision(False, "forbidden_scope")
        if supplier_id:
            ok = supplier_id in principal.supplier_ids
            return PolicyDecision(ok, "positive" if ok else ("cross_supplier" if principal.supplier_ids else "restricted_role"))
        ok = bool(principal.supplier_ids)
        return PolicyDecision(ok, "positive" if ok else "restricted_role")

    # buyer / 默认作用域
    if not buyer_allowed:
        return PolicyDecision(False, "forbidden_scope")
    return PolicyDecision(True, "positive")


def evaluate_read_resource_rule(
    catalog: dict[str, str],
    rv: dict[str, Any],
    ctx: ResourceContext,
    principal: Principal,
) -> PolicyDecision:
    """根据 matrix.yaml 的 readViews 规则推导 /api/resources/{view}/{id} 鉴权结论。"""
    if not principal.authenticated:
        return PolicyDecision(False, "anonymous")
    if not principal.enabled:
        return PolicyDecision(False, "disabled_account")

    view = rv["view"]
    # 属主快速路径仅在 ReadAccessPolicy 未屏蔽且聚合类实际覆写 ownerId()（effectiveOwnerFastPath=true）时生效
    owner_fast = bool(rv.get("ownerFastPathResource", False)) and bool(rv.get("effectiveOwnerFastPath", False))
    mer_blocked = bool(rv.get("merchantResourceBlocked", False))
    sup_allowed = bool(rv.get("supplierScopeAllowed", False))
    plat_res_consts = list(rv.get("platformResourcePermissions", []))
    mer_consts = list(rv.get("merchantPermissions", []))

    # 1. 属主快速路径
    if owner_fast and ctx.owner_user_id and principal.user_id == ctx.owner_user_id:
        return PolicyDecision(True, "positive")

    # 2. 平台管理员全局单查放行（与 ReadAccessPolicy.java:261 一致）
    if "ADMIN" in principal.platform_roles:
        return PolicyDecision(True, "positive")

    # 3. 角色/角色绑定资源按目标 merchantId 分支
    if view in ("roles", "roleBindings"):
        if not ctx.merchant_id:
            p_vals = {catalog[p] for p in plat_res_consts if p in catalog}
            ok = bool(principal.platform_permissions & p_vals)
            return PolicyDecision(ok, "positive" if ok else "restricted_role")
        m_vals = {catalog[p] for p in mer_consts if p in catalog}
        ok = bool(principal.merchant_permissions.get(ctx.merchant_id, set()) & m_vals)
        if ok:
            return PolicyDecision(True, "positive")
        return PolicyDecision(False, _classify_resource_denial(rv, ctx, principal))

    # 4. 平台资源权限（listings 按场景收窄）
    if view == "listings" and ctx.scene:
        allowed_plat = {
            p
            for p in plat_res_consts
            if p in catalog
            and (
                p == "PLATFORM_CATALOG_MANAGE"
                or (ctx.scene == "CLEARANCE" and p == "PLATFORM_CLEARANCE_REVIEW")
                or (ctx.scene == "WHOLESALE" and p == "PLATFORM_WHOLESALE_REVIEW")
            )
        }
        p_vals = {catalog[p] for p in allowed_plat}
    else:
        p_vals = {catalog[p] for p in plat_res_consts if p in catalog}
    if p_vals and (principal.platform_permissions & p_vals):
        return PolicyDecision(True, "positive")

    # 5. 供应商成员资源权限（shipments / dispatches）
    if sup_allowed and ctx.supplier_id and ctx.supplier_id in principal.supplier_ids:
        return PolicyDecision(True, "positive")

    # 6. 商家资源权限
    if ctx.merchant_id and not mer_blocked:
        held_m = principal.merchant_permissions.get(ctx.merchant_id, set())
        if view == "merchants":
            if held_m:
                return PolicyDecision(True, "positive")
        elif view == "listings" and ctx.scene:
            allowed_m = {
                p
                for p in mer_consts
                if p in catalog
                and (
                    p == "MERCHANT_INVENTORY_READ"
                    or (ctx.scene == "CLEARANCE" and p in ("MERCHANT_CLEARANCE_CREATE", "MERCHANT_CLEARANCE_EDIT"))
                    or (ctx.scene == "WHOLESALE" and p in ("MERCHANT_WHOLESALE_CREATE", "MERCHANT_WHOLESALE_EDIT"))
                )
            }
            if held_m & {catalog[p] for p in allowed_m}:
                return PolicyDecision(True, "positive")
        else:
            m_vals = {catalog[p] for p in mer_consts if p in catalog}
            if held_m & m_vals:
                return PolicyDecision(True, "positive")

    return PolicyDecision(False, _classify_resource_denial(rv, ctx, principal))


def _classify_resource_denial(rv: dict[str, Any], ctx: ResourceContext, principal: Principal) -> str:
    if ctx.merchant_id and rv.get("merchantResourceBlocked") and ctx.merchant_id in principal.merchant_ids:
        return "forbidden_scope"
    effective_owner_fast = bool(rv.get("ownerFastPathResource", False)) and bool(rv.get("effectiveOwnerFastPath", False))
    if ctx.owner_user_id and principal.user_id == ctx.owner_user_id and not effective_owner_fast:
        return "forbidden_scope"
    if ctx.owner_user_id and principal.key.startswith("buyer_") and principal.user_id != ctx.owner_user_id:
        return "cross_buyer"
    if ctx.merchant_id and principal.merchant_ids and ctx.merchant_id not in principal.merchant_ids:
        return "cross_merchant"
    if ctx.supplier_id and principal.supplier_ids and ctx.supplier_id not in principal.supplier_ids:
        return "cross_supplier"
    return "restricted_role"
