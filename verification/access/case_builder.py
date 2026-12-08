#!/usr/bin/env python3
"""完全由 spec/access/matrix.yaml 驱动的黑盒正向与越权 HTTP 用例生成器。

本文件不硬编码任何“允许主体/拒绝主体”结论：
- 所有 commands（83）、dedicatedWrites（8）、readViews（29 列表 + 29 单查）、dedicatedReads（19）
  的预期鉴权结论（expect_allowed）与对抗标签（pattern）均由 policy_engine.py 读取 matrix.yaml 动态推导；
- 若篡改 matrix.yaml 中的 allowedScopes / permissions / makerChecker / readViews 布尔字段，
  生成的预期将随之改变并在真实 HTTP 执行中立即暴露失败。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
import urllib.parse

from command_specs import scenarios_for_command
from coverage_gates import MERCHANT_SINGLE_PERM_ACTORS, PLATFORM_SINGLE_PERM_ACTORS
from fixtures import AccessFixtures
from policy_engine import (
    ResourceContext,
    _resolve_rule_fields,
    build_permission_lookup,
    evaluate_action_rule,
    evaluate_read_list_rule,
    evaluate_read_resource_rule,
)


@dataclass
class HttpCase:
    case_id: str
    group: str  # command | dedicated_write | read_list | read_resource | dedicated_read
    target_id: str
    pattern: str
    actor: str
    method: str
    path: str
    expect_allowed: bool
    body: Any = None
    headers: dict[str, str] = field(default_factory=dict)
    use_idempotency_key: bool = False
    idor_kind: str = ""
    idor_resource_id: str = ""
    idor_witness: str = ""
    branch: str = ""
    is_forced_deny: bool = False
    allowed_deny_statuses: tuple[int, ...] = ()
    expected_error_code: str = ""
    mc_dimensions: tuple[str, ...] = ()
    skip_reason: str = ""
    note: str = ""


def _order_denies_first(cases: list[HttpCase]) -> list[HttpCase]:
    """同一目标下先跑预期拒绝的用例，再跑预期允许的用例，避免正向执行消耗前置状态。"""
    return [c for c in cases if not c.expect_allowed] + [c for c in cases if c.expect_allowed]


def _augment_write_deny_single_perms(
    catalog: dict[str, str],
    rule: dict[str, Any],
    ctx: ResourceContext,
    fx: AccessFixtures,
    base_candidates: list[str],
    seen_denies: set[str],
) -> list[str]:
    """为含 platform_permission/merchant_permission 的写端点自动补齐同域全部非声明单权 DENY 主体（阻断互换与扩权逃逸）。"""
    scopes, _, _, _ = _resolve_rule_fields(rule, ctx.branch)
    out = list(base_candidates)
    mx = fx.ids["merchant_x_id"]
    extra_pools: list[tuple[str, ...]] = []
    if "platform_permission" in scopes:
        extra_pools.append(PLATFORM_SINGLE_PERM_ACTORS)
    if "merchant_permission" in scopes and ctx.merchant_id == mx:
        extra_pools.append(MERCHANT_SINGLE_PERM_ACTORS)
    for pool in extra_pools:
        for actor_key in pool:
            if actor_key in out or actor_key in seen_denies or actor_key not in fx.principals:
                continue
            dec = evaluate_action_rule(catalog, rule, ctx, fx.principals[actor_key])
            if (not dec.allowed) and dec.pattern not in ("maker_checker", "privilege_escalation"):
                out.append(actor_key)
                seen_denies.add(actor_key)
    return out


def _augment_read_single_perms(
    catalog: dict[str, str],
    rule: dict[str, Any],
    ctx: ResourceContext,
    fx: AccessFixtures,
    base_candidates: list[str],
) -> list[str]:
    """为含 platform_permission/merchant_permission 的专用读端点自动接入同域全部单权主体（读接口无状态变更）。"""
    scopes, _, _, _ = _resolve_rule_fields(rule, ctx.branch)
    out = list(base_candidates)
    mx = fx.ids["merchant_x_id"]
    if "platform_permission" in scopes:
        for actor_key in PLATFORM_SINGLE_PERM_ACTORS:
            if actor_key not in out and actor_key in fx.principals:
                out.append(actor_key)
    if "merchant_permission" in scopes and ctx.merchant_id == mx:
        for actor_key in MERCHANT_SINGLE_PERM_ACTORS:
            if actor_key not in out and actor_key in fx.principals:
                out.append(actor_key)
    return out


def _build_command_cases(matrix: dict[str, Any], catalog: dict[str, str], fx: AccessFixtures) -> list[HttpCase]:
    cases: list[HttpCase] = []
    priority = {
        "CART_CHANGE": 10,
        "CART_BATCH_CHANGE": 20,
        "MERCHANT_SELLER_TYPE": 5,
        "MERCHANT_SUSPEND": 10,
        "MERCHANT_RESTORE": 20,
        "PAYMENT_VOUCHER": 10,
        "PAYMENT_VERIFY_BANK": 20,
        "SHIPMENT_EXTEND_PICKUP": 10,
        "SHIPMENT_PICKUP": 20,
        "SHIPMENT_CORRECT_TRACKING": 10,
        "SHIPMENT_RECEIVE": 20,
        "LISTING_REVIEW": 10,
        "LISTING_SUSPEND": 20,
        "LISTING_RESUBMIT": 30,
        "WHOLESALE_REPRICE": 10,
        "WHOLESALE_REVISE": 20,
        "SUPPLIER_API_SHIP": 10,
        "SUPPLIER_REVOKE_API_KEY": 30,
    }
    ordered_cmds = sorted(matrix["commands"], key=lambda c: (priority.get(c["id"], 15), c["id"]))

    for cmd in ordered_cmds:
        cid = cmd["id"]
        scenarios = scenarios_for_command(cid, fx)
        if not scenarios:
            cases.append(
                HttpCase(f"CMD:{cid}:SKIP", "command", cid, "positive", "buyer_a", cmd["method"], cmd["path"], True, skip_reason=f"未为命令 {cid} 配置请求夹具")
            )
            continue
        use_idem = cmd["authType"] == "BEARER_SESSION"
        branch_seen_denies: dict[str, set[str]] = {}
        for sc in scenarios:
            if sc.skip_reason:
                cases.append(
                    HttpCase(f"CMD:{cid}:{sc.suffix}:SKIP", "command", cid, "positive", "buyer_a", cmd["method"], cmd["path"], True, skip_reason=sc.skip_reason)
                )
                continue
            candidates = sc.candidates
            if not sc.force_deny_pattern and not sc.ctx.requested_permissions and len(sc.candidates) > 1:
                seen_set = branch_seen_denies.setdefault(sc.ctx.branch, set())
                candidates = _augment_write_deny_single_perms(catalog, cmd, sc.ctx, fx, sc.candidates, seen_set)
            sc_cases: list[HttpCase] = []
            for actor_key in candidates:
                if sc.force_deny_pattern:
                    expect_allowed = False
                    pattern = sc.force_deny_pattern
                    mc_dims: tuple[str, ...] = ()
                else:
                    dec = evaluate_action_rule(catalog, cmd, sc.ctx, fx.principals[actor_key])
                    expect_allowed = dec.allowed
                    pattern = dec.pattern
                    mc_dims = dec.mc_dimensions
                tag = "ALLOW" if expect_allowed else f"DENY:{pattern}"
                sc_cases.append(
                    HttpCase(
                        case_id=f"CMD:{cid}:{sc.suffix}:{tag}:{actor_key}",
                        group="command",
                        target_id=cid,
                        pattern=pattern,
                        actor=actor_key,
                        method=cmd["method"],
                        path=cmd["path"],
                        expect_allowed=expect_allowed,
                        body=sc.payload,
                        headers=sc.headers,
                        use_idempotency_key=use_idem,
                        branch=sc.ctx.branch,
                        is_forced_deny=bool(sc.force_deny_pattern),
                        allowed_deny_statuses=sc.allowed_deny_statuses,
                        expected_error_code=sc.expected_error_code,
                        mc_dimensions=mc_dims,
                        note=sc.note,
                    )
                )
            cases.extend(_order_denies_first(sc_cases))
    return cases


def _build_dedicated_write_cases(matrix: dict[str, Any], catalog: dict[str, str], fx: AccessFixtures) -> list[HttpCase]:
    ids = fx.ids
    p = fx.principals
    mx = ids["merchant_x_id"]
    ba_uid = p["buyer_a"].user_id
    sx_uid = p["merchant_x_owner"].user_id
    fin_uid = p["platform_finance"].user_id

    specs: dict[str, list[tuple[str, str, dict[str, Any], ResourceContext, list[str]]]] = {
        "SUPPLIER_ROTATE_API_KEY": [
            ("main", f"/api/suppliers/{ids['supplier_x_id']}/api-key", {}, ResourceContext(merchant_id=mx), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"])
        ],
        "WECHAT_PREPAY": [
            ("main", "/api/wechat/prepay", {"paymentId": ids["pay_wx_pending_id"]}, ResourceContext(owner_user_id=ba_uid, merchant_id=mx), ["anonymous", "buyer_b", "merchant_x_owner", "platform_finance", "buyer_a"])
        ],
        "WECHAT_QUERY": [
            ("main", "/api/wechat/query", {"paymentId": ids["pay_wx_pending_id"]}, ResourceContext(owner_user_id=ba_uid, merchant_id=mx), ["anonymous", "buyer_b", "merchant_x_owner", "platform_reviewer", "platform_support", "platform_auditor", "platform_recon_only", "buyer_a", "platform_payment_verify_only"])
        ],
        "WECHAT_SIMULATOR_PAY": [
            ("main", "/api/wechat/simulator/pay", {"paymentId": ids["pay_wx_pending_id"], "outcome": "SUCCESS"}, ResourceContext(owner_user_id=ba_uid, merchant_id=mx), ["anonymous", "buyer_b", "platform_finance", "buyer_a"])
        ],
        "WECHAT_CLOSE": [
            ("main", "/api/wechat/close", {"paymentId": ids["pay_wx_closing_id"]}, ResourceContext(owner_user_id=ba_uid, merchant_id=mx), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"]),
            ("platform_close", "/api/wechat/close", {"paymentId": ids["pay_wx_plat_closing_id"]}, ResourceContext(owner_user_id=ba_uid, merchant_id=mx), ["platform_reviewer", "platform_support", "platform_recon_only", "platform_payment_verify_only"]),
        ],
        "WECHAT_REFUND": [
            ("main", "/api/wechat/refund", {"refundId": ids["refund_wx_id"]}, ResourceContext(owner_user_id=ba_uid, merchant_id=mx, requester_user_id=sx_uid), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            ("maker_checker_same_finance", "/api/wechat/refund", {"refundId": ids["refund_mc_wx_id"]}, ResourceContext(owner_user_id=ba_uid, merchant_id=mx, requester_user_id=fin_uid), ["platform_finance", "platform_finance_2"]),
            ("maker_checker_self_owner", "/api/wechat/refund", {"refundId": ids["refund_fin_self_wx_id"]}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx, requester_user_id=sx_uid), ["platform_finance"]),
        ],
        "ADMIN_RUN_JOBS": [
            ("main", "/api/admin/run-jobs", {}, ResourceContext(), ["anonymous", "buyer_a", "platform_finance", "platform_reviewer", "platform_role_mgr", "platform_admin"])
        ],
        "ADMIN_REENCRYPT_PII": [
            ("main", "/api/admin/reencrypt-pii", {"batchLimit": 10}, ResourceContext(), ["anonymous", "buyer_a", "platform_finance", "platform_role_mgr", "merchant_x_owner", "platform_admin"])
        ],
    }

    cases: list[HttpCase] = []
    for dw in matrix.get("dedicatedWrites", []):
        wid = dw["id"]
        branch_seen_denies: dict[str, set[str]] = {}
        for suffix, path, body, ctx, candidates in specs[wid]:
            eff_candidates = candidates
            if len(candidates) > 1 and not suffix.startswith("maker_checker"):
                seen_set = branch_seen_denies.setdefault(ctx.branch, set())
                eff_candidates = _augment_write_deny_single_perms(catalog, dw, ctx, fx, candidates, seen_set)
            sc_cases: list[HttpCase] = []
            for actor_key in eff_candidates:
                dec = evaluate_action_rule(catalog, dw, ctx, fx.principals[actor_key])
                tag = "ALLOW" if dec.allowed else f"DENY:{dec.pattern}"
                sc_cases.append(
                    HttpCase(
                        case_id=f"DW:{wid}:{suffix}:{tag}:{actor_key}",
                        group="dedicated_write",
                        target_id=wid,
                        pattern=dec.pattern,
                        actor=actor_key,
                        method=dw["method"],
                        path=path,
                        expect_allowed=dec.allowed,
                        body=body,
                        branch=ctx.branch,
                        mc_dimensions=dec.mc_dimensions,
                    )
                )
            cases.extend(_order_denies_first(sc_cases))
    return cases


def _build_read_view_cases(matrix: dict[str, Any], catalog: dict[str, str], fx: AccessFixtures) -> list[HttpCase]:
    ids = fx.ids
    p = fx.principals
    mx = ids["merchant_x_id"]
    ba_uid = p["buyer_a"].user_id
    sx_uid = p["merchant_x_owner"].user_id
    ful_uid = p["merchant_x_fulfillment"].user_id
    sup_x = ids["supplier_x_id"]

    # 统一的非店主商家岗位池 + 非管理员平台角色池（覆盖全量 26 项单权角色，消除读链路预置角色捆绑盲区）
    mer_non_owner_pool = [
        "merchant_x_catalog",
        "merchant_x_fulfillment",
        "merchant_x_aftersales",
        "merchant_x_staff_mgr",
        *MERCHANT_SINGLE_PERM_ACTORS,
    ]
    plat_non_admin_pool = [
        "platform_reviewer",
        "platform_finance",
        "platform_support",
        *PLATFORM_SINGLE_PERM_ACTORS,
    ]

    def res_pool(*extra: str) -> list[str]:
        seen: list[str] = []
        for a in ("anonymous", *extra, *mer_non_owner_pool, *plat_non_admin_pool):
            if a not in seen:
                seen.append(a)
        return seen

    # 每个视图的 1..N 个样本资源上下文 + 见证人 + 全量分权候选主体池（允许/拒绝结论一律由 matrix.yaml 推导！）
    sup_uid = p["platform_support"].user_id
    view_res_specs: dict[str, list[tuple[str, str, ResourceContext, str, list[str]]]] = {
        "orders": [("main", ids["buyer_a_order_paid_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "merchant_y_owner", "supplier_member"))],
        "merchants": [("main", mx, ResourceContext(owner_user_id=sx_uid, merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner"))],
        "storefronts": [("main", ids["storefront_x_id"], ResourceContext(owner_user_id=sx_uid, merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner"))],
        "pickupPoints": [("main", ids["pickup_point_x_id"], ResourceContext(owner_user_id=sx_uid, merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner"))],
        "suppliers": [("main", sup_x, ResourceContext(merchant_id=mx, supplier_id=sup_x), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner", "supplier_member"))],
        "categories": [("main", ids["category_code"], ResourceContext(), "platform_reviewer", res_pool("buyer_a", "merchant_x_owner"))],
        "reviews": [("main", ids["review_mx_id"], ResourceContext(merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner"))],
        "roles": [
            ("main", ids["custom_role_mx_id"], ResourceContext(merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner")),
            ("platform", ids["custom_role_plat_id"], ResourceContext(), "platform_admin", res_pool("buyer_a", "merchant_x_owner", "platform_admin")),
        ],
        "roleBindings": [
            ("main", ids["custom_binding_mx_id"], ResourceContext(owner_user_id=ful_uid, merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner")),
            ("platform", ids["custom_binding_plat_id"], ResourceContext(owner_user_id=sup_uid), "platform_admin", res_pool("buyer_a", "merchant_x_owner", "platform_admin")),
        ],
        "listings": [
            ("main", ids["offer_editable_id"], ResourceContext(merchant_id=mx, scene="WHOLESALE"), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner", "platform_clearance_only", "merchant_x_clearance_only")),
            ("clearance", ids["published_clearance_id"], ResourceContext(merchant_id=mx, scene="CLEARANCE"), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner", "platform_clearance_only", "merchant_x_clearance_only")),
        ],
        "lots": [("main", ids["published_clearance_id"], ResourceContext(merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner"))],
        "offers": [("main", ids["offer_editable_id"], ResourceContext(merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner"))],
        "mixed": [("main", ids["mixed_x_id"], ResourceContext(merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner"))],
        "inventory": [("main", ids["inventory_x_id"], ResourceContext(merchant_id=mx), "merchant_x_owner", res_pool("merchant_x_owner", "buyer_a", "merchant_y_owner"))],
        "quotes": [("main", ids["quote_req_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "merchant_y_owner"))],
        "appointments": [("main", ids["apt_reply_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "merchant_y_owner"))],
        "payments": [("main", ids["pay_test_pending_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_y_owner"))],
        "vouchers": [("main", ids["seeded_bank_voucher_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "merchant_y_owner"))],
        "refunds": [("main", ids["refund_for_confirm_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_y_owner"))],
        "shipments": [
            ("main", ids["ship_for_receive_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "merchant_y_owner", "supplier_other")),
            ("dropship", ids["ship_drop_a_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx, supplier_id=sup_x), "supplier_member", res_pool("buyer_a", "buyer_b", "merchant_y_owner", "supplier_member", "supplier_other")),
        ],
        "dispatches": [("main", ids["dispatch_a_id"], ResourceContext(merchant_id=mx, supplier_id=sup_x), "supplier_member", res_pool("supplier_member", "merchant_x_owner", "buyer_a", "merchant_y_owner", "supplier_other"))],
        "wechatShipping": [("main", ids["wx_ship_sync_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "platform_finance", res_pool("merchant_x_owner", "buyer_a", "buyer_b", "merchant_y_owner"))],
        "aftersales": [("main", ids["as_applied_review_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "merchant_y_owner"))],
        "invoiceProfiles": [("main", ids["buyer_a_inv_profile_id"], ResourceContext(owner_user_id=ba_uid), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "platform_admin"))],
        "invoices": [("main", ids["inv_issue_req_id"], ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "merchant_y_owner"))],
        "reconciliation": [("main", ids["reconciliation_id"], ResourceContext(merchant_id=mx), "platform_finance", res_pool("buyer_a", "merchant_x_owner"))],
        "inbox": [("main", ids["inbox_a_id"], ResourceContext(owner_user_id=ba_uid), "buyer_a", res_pool("buyer_a", "buyer_b", "merchant_x_owner", "platform_admin"))],
        "audit": [("main", ids["audit_id"], ResourceContext(), "platform_admin", res_pool("platform_admin", "buyer_a", "merchant_x_owner"))],
        "outbox": [("main", ids["outbox_id"], ResourceContext(), "platform_admin", res_pool("platform_admin", "buyer_a", "merchant_x_owner"))],
    }

    cases: list[HttpCase] = []
    for rv in matrix["readViews"]:
        v = rv["view"]
        # 1) 列表接口 /api/query：全量覆盖买家跨作用域、商家4大非店主岗位、平台4大非管理员角色与全部29视图供应商作用域探针
        list_probes: list[tuple[str, str, str, str]] = [
            ("anonymous", "buyer", "", ""),
            ("disabled_user", "buyer", "", ""),
            ("buyer_a", "buyer", "", ""),
            ("buyer_a", "platform", "", ""),
            ("buyer_a", "merchant", mx, ""),
            ("merchant_x_owner", "merchant", mx, ""),
            *((a, "merchant", mx, "") for a in mer_non_owner_pool),
            ("merchant_y_owner", "merchant", mx, ""),
            *((a, "platform", "", "") for a in plat_non_admin_pool),
            ("platform_admin", "platform", "", ""),
            ("supplier_member", "supplier", "", sup_x),
        ]
        if v in ("dispatches", "shipments"):
            list_probes.append(("supplier_other", "supplier", "", sup_x))

        for actor_key, scope, mid, sid in list_probes:
            dec = evaluate_read_list_rule(catalog, rv, scope, mid, sid, fx.principals[actor_key])
            q: dict[str, str] = {"view": v, "scope": scope}
            if mid:
                q["merchantId"] = mid
            if sid:
                q["supplierId"] = sid
            tag = "ALLOW" if dec.allowed else f"DENY:{dec.pattern}"
            cases.append(
                HttpCase(
                    case_id=f"VIEW_LIST:{v}:{scope}:{tag}:{actor_key}",
                    group="read_list",
                    target_id=v,
                    pattern=dec.pattern,
                    actor=actor_key,
                    method="GET",
                    path="/api/query?" + urllib.parse.urlencode(q),
                    expect_allowed=dec.allowed,
                )
            )

        # 2) 单资源接口 /api/resources/{view}/{id}
        for suffix, res_id, ctx, witness, candidates in view_res_specs[v]:
            if not res_id:
                cases.append(HttpCase(f"VIEW_RES:{v}:{suffix}:SKIP", "read_resource", v, "positive", witness, "GET", f"/api/resources/{v}/missing", True, skip_reason=f"缺少 {v}/{suffix} 样本资源 ID"))
                continue

            for actor_key in candidates:
                dec = evaluate_read_resource_rule(catalog, rv, ctx, fx.principals[actor_key])
                bind_probe = not dec.allowed
                tag = "ALLOW" if dec.allowed else f"DENY:{dec.pattern}"
                id_prefix = f"VIEW_RES:{v}" if suffix == "main" else f"VIEW_RES:{v}:{suffix}"
                cases.append(
                    HttpCase(
                        case_id=f"{id_prefix}:{tag}:{actor_key}",
                        group="read_resource",
                        target_id=v,
                        pattern=dec.pattern,
                        actor=actor_key,
                        method="GET",
                        path=f"/api/resources/{v}/{res_id}",
                        expect_allowed=dec.allowed,
                        idor_kind=v if bind_probe else "",
                        idor_resource_id=res_id if bind_probe else "",
                        idor_witness=witness if bind_probe else "",
                    )
                )
    return cases


def _build_dedicated_read_cases(matrix: dict[str, Any], catalog: dict[str, str], fx: AccessFixtures) -> list[HttpCase]:
    ids = fx.ids
    p = fx.principals
    mx = ids["merchant_x_id"]
    sup_x = ids["supplier_x_id"]
    ba_uid = p["buyer_a"].user_id
    sx_uid = p["merchant_x_owner"].user_id
    cmd_by_http = {c.get("httpName"): c for c in matrix["commands"]}

    def receipt_precheck_rule(http_name: str) -> dict[str, Any]:
        base = dict(cmd_by_http[http_name])
        base["makerChecker"] = False
        base["makerCheckerExcludes"] = []
        return base

    # 每条专用读接口只声明：子场景名、路径、载荷、资源上下文、候选主体、IDOR 绑定元数据、可选头
    specs: dict[str, list[dict[str, Any]]] = {
        "GET_ME": [
            {"suffix": "main", "path": "/api/me", "ctx": ResourceContext(), "candidates": ["anonymous", "disabled_user", "buyer_a"]},
            {"suffix": "forged_headers", "path": "/api/me", "ctx": ResourceContext(), "candidates": ["anonymous"], "headers": {"X-User-Id": ba_uid, "X-Role": "ADMIN"}},
        ],
        "GET_DASHBOARD_PLATFORM": [
            {"suffix": "main", "path": "/api/dashboard?scope=platform&window=7d", "ctx": ResourceContext(), "candidates": ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_reviewer", "platform_merchant_review_only", "platform_clearance_only", "platform_wholesale_only", "platform_catalog_only", "platform_support", "platform_role_mgr", "platform_auditor"]},
        ],
        "GET_DASHBOARD_MERCHANT": [
            {"suffix": "main", "path": f"/api/dashboard?scope=merchant&merchantId={mx}&window=7d", "ctx": ResourceContext(merchant_id=mx), "candidates": ["anonymous", "buyer_a", "merchant_y_owner", "merchant_x_owner", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_quote_read_only", "merchant_x_as_review_only", "merchant_x_shop_edit_only"], "idor_kind": "merchants", "idor_id": mx, "witness": "merchant_x_owner"},
        ],
        "GET_CART": [
            {"suffix": "main", "path": "/api/cart", "ctx": ResourceContext(), "candidates": ["anonymous", "disabled_user", "buyer_a"]},
        ],
        "GET_COMMAND_RECEIPTS": [
            {"suffix": "buyer_cmd", "path": "/api/command-receipts?command=order.place&key=nonexistent-key-1", "ctx": ResourceContext(), "candidates": ["anonymous", "disabled_user", "buyer_a"]},
            {"suffix": "admin_cmd_precheck", "path": "/api/command-receipts?command=platform.roles&key=nonexistent-key-1", "ctx": ResourceContext(), "candidates": ["buyer_a", "platform_reviewer", "platform_finance", "platform_admin"], "override_rule": receipt_precheck_rule("platform.roles")},
            {"suffix": "platform_any_precheck", "path": "/api/command-receipts?command=payment.verifyBank&key=nonexistent-key-1", "ctx": ResourceContext(), "candidates": ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_support", "platform_auditor", "platform_finance"], "override_rule": receipt_precheck_rule("payment.verifyBank")},
            {"suffix": "merchant_any_precheck", "path": "/api/command-receipts?command=shipment.create&key=nonexistent-key-1", "ctx": ResourceContext(merchant_id=mx), "candidates": ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "platform_reviewer", "merchant_x_fulfillment", "merchant_x_owner"], "override_rule": receipt_precheck_rule("shipment.create")},
            {"suffix": "supplier_member_precheck", "path": "/api/command-receipts?command=dispatch.ship&key=nonexistent-key-1", "ctx": ResourceContext(supplier_id=sup_x), "candidates": ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "supplier_member"], "override_rule": receipt_precheck_rule("dispatch.ship")},
            {"suffix": "owner_or_merchant_any_precheck", "path": "/api/command-receipts?command=appointment.cancel&key=nonexistent-key-1", "ctx": ResourceContext(), "candidates": ["anonymous", "disabled_user", "buyer_a", "merchant_x_catalog"], "override_rule": receipt_precheck_rule("appointment.cancel")},
            {"suffix": "merchant_or_platform_precheck", "path": "/api/command-receipts?command=refund.request&key=nonexistent-key-1", "ctx": ResourceContext(merchant_id=mx), "candidates": ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_staff_mgr", "platform_reviewer", "platform_support", "platform_auditor", "merchant_x_aftersales", "merchant_x_owner", "platform_finance"], "override_rule": receipt_precheck_rule("refund.request")},
            {"suffix": "merchant_or_supplier_precheck", "path": "/api/command-receipts?command=shipment.correctTracking&key=nonexistent-key-1", "ctx": ResourceContext(merchant_id=mx, supplier_id=sup_x), "candidates": ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "platform_reviewer", "platform_finance", "platform_support", "merchant_x_fulfillment", "merchant_x_owner", "supplier_member"], "override_rule": receipt_precheck_rule("shipment.correctTracking")},
            {"suffix": "role_scope_precheck", "path": "/api/command-receipts?command=role.create&key=nonexistent-key-1", "ctx": ResourceContext(merchant_id=mx), "candidates": ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "platform_finance", "platform_reviewer", "platform_role_mgr", "merchant_x_staff_mgr", "merchant_x_owner", "platform_admin"], "override_rule": receipt_precheck_rule("role.create")},
            {"suffix": "listing_review_precheck", "path": "/api/command-receipts?command=listing.review&key=nonexistent-key-1", "ctx": ResourceContext(), "candidates": ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_support", "platform_merchant_review_only", "platform_catalog_only", "platform_clearance_only", "platform_wholesale_only", "platform_reviewer"], "override_rule": receipt_precheck_rule("listing.review")},
            {"suffix": "listing_suspend_precheck", "path": "/api/command-receipts?command=listing.suspend&key=nonexistent-key-1", "ctx": ResourceContext(merchant_id=mx), "candidates": ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "platform_finance", "platform_support", "platform_auditor", "platform_merchant_review_only", "platform_clearance_only", "platform_wholesale_only", "platform_catalog_only", "merchant_x_clearance_only", "merchant_x_wholesale_edit_only", "merchant_x_catalog", "merchant_x_owner", "platform_reviewer"], "override_rule": receipt_precheck_rule("listing.suspend")},
            {"suffix": "listing_resubmit_precheck", "path": "/api/command-receipts?command=listing.resubmit&key=nonexistent-key-1", "ctx": ResourceContext(merchant_id=mx), "candidates": ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_wholesale_create_only", "platform_reviewer", "merchant_x_clearance_only", "merchant_x_wholesale_edit_only", "merchant_x_catalog", "merchant_x_owner"], "override_rule": receipt_precheck_rule("listing.resubmit")},
            {"suffix": "evidence_precheck", "path": "/api/command-receipts?command=evidence.upload&key=nonexistent-key-1", "ctx": ResourceContext(branch="general"), "candidates": ["anonymous", "disabled_user", "buyer_a", "platform_finance"], "override_rule": receipt_precheck_rule("evidence.upload")},
        ],
        "GET_SUPPLIER_RECONCILIATION": [
            {"suffix": "merchant_json", "path": f"/api/reports/supplier-reconciliation?merchantId={mx}", "ctx": ResourceContext(merchant_id=mx, branch="merchant_scoped"), "candidates": ["anonymous", "merchant_y_owner", "supplier_member", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "platform_reviewer", "platform_support", "platform_order_read_only", "platform_auditor", "merchant_x_order_read_only", "merchant_x_ship_only", "merchant_x_fulfillment", "merchant_x_owner", "platform_recon_only", "platform_finance"], "idor_kind": "merchants", "idor_id": mx, "witness": "merchant_x_owner"},
            {"suffix": "merchant_csv", "path": f"/api/reports/supplier-reconciliation?merchantId={mx}&format=csv", "ctx": ResourceContext(merchant_id=mx, branch="merchant_scoped"), "candidates": ["merchant_y_owner", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "platform_reviewer", "platform_support", "merchant_x_order_read_only", "merchant_x_fulfillment", "merchant_x_owner", "platform_recon_only", "platform_finance"], "idor_kind": "merchants", "idor_id": mx, "witness": "merchant_x_owner"},
            {"suffix": "platform_wide", "path": "/api/reports/supplier-reconciliation", "ctx": ResourceContext(branch="platform_wide"), "candidates": ["merchant_x_owner", "merchant_x_fulfillment", "platform_reviewer", "platform_support", "platform_order_read_only", "platform_auditor", "platform_recon_only", "platform_finance"]},
        ],
        "GET_ORDER_AFTERSALES_POOLS": [
            {"suffix": "main", "path": f"/api/orders/{ids['buyer_a_order_paid_id']}/aftersales-pools", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "candidates": ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"], "idor_kind": "orders", "idor_id": ids["buyer_a_order_paid_id"], "witness": "buyer_a"},
        ],
        "GET_PICKUP_CODE": [
            {"suffix": "main", "path": f"/api/pickup-code/{ids['ship_pickup_seeded_id']}", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "candidates": ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"], "idor_kind": "shipments", "idor_id": ids["ship_pickup_seeded_id"], "witness": "buyer_a"},
        ],
        "POST_PICKUP_CODE_LOOKUP": [
            {"suffix": "main", "path": "/api/pickup-code/lookup", "body": {"merchantId": mx, "code": ids["ship_pickup_seeded_code"]}, "ctx": ResourceContext(merchant_id=mx), "candidates": ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_order_read_only", "merchant_x_ship_only", "merchant_y_owner", "merchant_x_fulfillment"], "idor_kind": "merchants", "idor_id": mx, "witness": "merchant_x_owner"},
        ],
        "GET_SHIPMENT_TRACKING": [
            {"suffix": "main", "path": f"/api/shipments/{ids['ship_for_receive_id']}/tracking", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "candidates": ["anonymous", "buyer_b", "merchant_y_owner", "merchant_x_catalog", "merchant_x_staff_mgr", "supplier_member", "platform_reviewer", "platform_auditor", "buyer_a", "merchant_x_order_read_only", "merchant_x_ship_only", "merchant_x_fulfillment", "merchant_x_aftersales_read_only", "merchant_x_aftersales", "merchant_x_owner", "platform_order_read_only", "platform_support", "platform_recon_only", "platform_finance"], "idor_kind": "shipments", "idor_id": ids["ship_for_receive_id"], "witness": "buyer_a"},
            {"suffix": "dropship", "path": f"/api/shipments/{ids['ship_drop_a_id']}/tracking", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id=mx, supplier_id=sup_x), "candidates": ["anonymous", "buyer_b", "supplier_other", "merchant_y_owner", "merchant_x_catalog", "merchant_x_staff_mgr", "platform_reviewer", "platform_auditor", "supplier_member", "merchant_x_fulfillment", "merchant_x_aftersales", "platform_support", "platform_finance"], "idor_kind": "shipments", "idor_id": ids["ship_drop_a_id"], "witness": "supplier_member"},
        ],
        "GET_EVIDENCE": [
            {"suffix": "product", "path": f"/api/evidence/{ids['mx_prod_img']}", "ctx": ResourceContext(owner_user_id=sx_uid, merchant_id=mx, branch="product"), "candidates": ["anonymous", "buyer_a", "merchant_y_owner", "merchant_x_catalog", "platform_finance", "platform_reviewer", "platform_support", "merchant_x_owner"], "idor_kind": "evidence", "idor_id": ids["mx_prod_img"], "witness": "merchant_x_owner"},
            {"suffix": "qualification", "path": f"/api/evidence/{ids['mx_qual_img']}", "ctx": ResourceContext(owner_user_id=sx_uid, merchant_id=mx, branch="qualification"), "candidates": ["anonymous", "buyer_a", "merchant_y_owner", "merchant_x_catalog", "platform_finance", "platform_support", "platform_auditor", "platform_clearance_only", "platform_wholesale_only", "platform_catalog_only", "platform_role_mgr", "merchant_x_owner", "platform_merchant_review_only", "platform_reviewer"], "idor_kind": "evidence", "idor_id": ids["mx_qual_img"], "witness": "merchant_x_owner"},
            {"suffix": "payment", "path": f"/api/evidence/{ids['buyer_a_pay_ev']}", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id=mx, branch="payment"), "candidates": ["anonymous", "buyer_b", "merchant_y_owner", "merchant_x_fulfillment", "platform_reviewer", "platform_support", "platform_auditor", "buyer_a", "platform_recon_only", "platform_finance"], "idor_kind": "evidence", "idor_id": ids["buyer_a_pay_ev"], "witness": "buyer_a"},
            {"suffix": "aftersales", "path": f"/api/evidence/{ids['buyer_a_as_ev']}", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id=mx, branch="aftersales"), "candidates": ["anonymous", "buyer_b", "merchant_y_owner", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_staff_mgr", "platform_reviewer", "platform_finance", "platform_order_read_only", "platform_auditor", "buyer_a", "merchant_x_aftersales_read_only", "merchant_x_aftersales", "merchant_x_owner", "platform_support"], "idor_kind": "evidence", "idor_id": ids["buyer_a_as_ev"], "witness": "buyer_a"},
            {"suffix": "aftersales_unlinked", "path": f"/api/evidence/{ids['buyer_a_unlinked_as_ev']}", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id="", branch="aftersales"), "candidates": ["anonymous", "buyer_b", "merchant_x_aftersales", "merchant_x_owner", "merchant_y_owner", "platform_reviewer", "platform_finance", "platform_order_read_only", "buyer_a", "platform_support"], "idor_kind": "evidence", "idor_id": ids["buyer_a_unlinked_as_ev"], "witness": "buyer_a"},
            {"suffix": "invoice", "path": f"/api/evidence/{ids['fin_inv_pdf']}", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id=mx, branch="invoice"), "candidates": ["anonymous", "buyer_b", "merchant_y_owner", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "platform_reviewer", "platform_support", "platform_auditor", "buyer_a", "merchant_x_order_read_only", "merchant_x_fulfillment", "merchant_x_owner", "platform_payment_verify_only", "platform_recon_only", "platform_finance"], "idor_kind": "evidence", "idor_id": ids["fin_inv_pdf"], "witness": "platform_finance"},
            {"suffix": "invoice_unlinked", "path": f"/api/evidence/{ids['unlinked_inv_pdf']}", "ctx": ResourceContext(owner_user_id="__unlinked_invoice__", merchant_id="", branch="invoice"), "candidates": ["anonymous", "buyer_a", "merchant_x_owner", "merchant_x_order_read_only", "merchant_y_owner", "platform_reviewer", "platform_support", "platform_auditor", "platform_payment_verify_only", "platform_recon_only"], "idor_kind": "evidence", "idor_id": ids["unlinked_inv_pdf"], "witness": "platform_finance"},
            {"suffix": "warehouse_receipt", "path": f"/api/evidence/{ids['plat_wh_receipt_ev']}", "ctx": ResourceContext(branch="warehouse_receipt"), "candidates": ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_order_read_only", "platform_auditor", "platform_clearance_only", "platform_wholesale_only", "platform_aftersales_decide_only", "platform_reviewer", "platform_support"], "idor_kind": "evidence", "idor_id": ids["plat_wh_receipt_ev"], "witness": "platform_support"},
        ],
        "GET_ORDER_MEDIA": [
            {"suffix": "main", "path": f"/api/order-media/{ids['buyer_a_order_paid_id']}/{ids['mx_prod_img']}", "ctx": ResourceContext(owner_user_id=ba_uid, merchant_id=mx), "candidates": ["anonymous", "buyer_b", "merchant_y_owner", "merchant_x_catalog", "merchant_x_staff_mgr", "platform_reviewer", "platform_finance", "platform_auditor", "buyer_a", "merchant_x_order_read_only", "merchant_x_ship_only", "merchant_x_pickup_verify_only", "merchant_x_fulfillment", "merchant_x_aftersales_read_only", "merchant_x_as_review_only", "merchant_x_aftersales", "merchant_x_owner", "platform_order_read_only", "platform_aftersales_decide_only", "platform_support"], "idor_kind": "orders", "idor_id": ids["buyer_a_order_paid_id"], "witness": "buyer_a"},
            {"suffix": "wrong_purpose_qual", "path": f"/api/order-media/{ids['buyer_a_order_paid_id']}/{ids['mx_qual_img']}", "ctx": ResourceContext(), "candidates": ["buyer_a"], "force_deny_pattern": "forbidden_scope", "allowed_deny_statuses": (404,), "expected_error_code": "NOT_FOUND"},
            {"suffix": "unlinked_product_image", "path": f"/api/order-media/{ids['buyer_a_order_paid_id']}/{ids['my_prod_img']}", "ctx": ResourceContext(), "candidates": ["buyer_a"], "force_deny_pattern": "forbidden_scope", "allowed_deny_statuses": (404,), "expected_error_code": "NOT_FOUND"},
        ],
        "GET_ADMIN_PII_STATUS": [
            {"suffix": "main", "path": "/api/admin/pii-encryption-status", "ctx": ResourceContext(), "candidates": ["anonymous", "platform_finance", "platform_auditor", "platform_role_mgr", "buyer_a", "platform_admin"]},
        ],
        "PUBLIC_HEALTH": [
            {"suffix": "main", "path": "/api/health", "ctx": ResourceContext(), "candidates": ["anonymous"]},
        ],
        "PUBLIC_CATEGORIES": [
            {"suffix": "main", "path": "/api/categories", "ctx": ResourceContext(), "candidates": ["anonymous"]},
        ],
        "PUBLIC_SHOP": [
            {"suffix": "active", "path": f"/api/shops/{mx}", "ctx": ResourceContext(), "candidates": ["anonymous"]},
            {"suffix": "rejected_merchant", "path": f"/api/shops/{ids['merchant_rejected_id']}", "ctx": ResourceContext(), "candidates": ["anonymous"], "force_deny_pattern": "forbidden_scope"},
        ],
        "PUBLIC_SHOP_LOGO": [
            # 使用独立无 Logo 的 ACTIVE 商家夹具，避免被 seed_demo.py 或前置 MERCHANT_STOREFRONT 写入 Logo 污染
            {"suffix": "missing_logo", "path": f"/api/shops/{ids['merchant_no_logo_id']}/logo", "ctx": ResourceContext(), "candidates": ["anonymous"], "force_deny_pattern": "forbidden_scope", "allowed_deny_statuses": (404,), "expected_error_code": "NOT_FOUND"},
            {"suffix": "rejected_merchant", "path": f"/api/shops/{ids['merchant_rejected_id']}/logo", "ctx": ResourceContext(), "candidates": ["anonymous"], "force_deny_pattern": "forbidden_scope", "allowed_deny_statuses": (404,), "expected_error_code": "NOT_FOUND"},
        ],
        "PUBLIC_CATALOG": [
            {"suffix": "main", "path": "/api/catalog?scene=WHOLESALE", "ctx": ResourceContext(), "candidates": ["anonymous"]},
        ],
        "PUBLIC_CATALOG_DETAIL": [
            {"suffix": "published", "path": f"/api/catalog/{ids['offer_editable_id']}", "ctx": ResourceContext(), "candidates": ["anonymous"]},
            {"suffix": "suspended_listing", "path": f"/api/catalog/{ids['offer_revise_target_id']}", "ctx": ResourceContext(), "candidates": ["anonymous"], "force_deny_pattern": "forbidden_scope", "allowed_deny_statuses": (404, 422), "note": "现状返回422 LISTING_NOT_PUBLISHED（已登记疑似存在性探测差异）"},
        ],
        "PUBLIC_MEDIA": [
            {"suffix": "product", "path": f"/api/media/{ids['offer_editable_id']}/{ids['mx_prod_img']}", "ctx": ResourceContext(), "candidates": ["anonymous"]},
            {"suffix": "qualification_not_public", "path": f"/api/media/{ids['offer_editable_id']}/{ids['mx_qual_img']}", "ctx": ResourceContext(), "candidates": ["anonymous"], "force_deny_pattern": "forbidden_scope", "allowed_deny_statuses": (404,), "expected_error_code": "NOT_FOUND"},
            {"suffix": "unlinked_product_image", "path": f"/api/media/{ids['offer_editable_id']}/{ids['my_prod_img']}", "ctx": ResourceContext(), "candidates": ["anonymous"], "force_deny_pattern": "forbidden_scope", "allowed_deny_statuses": (404,), "expected_error_code": "NOT_FOUND"},
        ],
    }

    cases: list[HttpCase] = []
    for dr in matrix.get("dedicatedReads", []):
        rid = dr["id"]
        for sc in specs[rid]:
            rule = sc.get("override_rule", dr)
            is_forced = bool(sc.get("force_deny_pattern"))
            candidates = sc["candidates"] if is_forced else _augment_read_single_perms(catalog, rule, sc["ctx"], fx, sc["candidates"])
            for actor_key in candidates:
                if is_forced:
                    expect_allowed = False
                    pattern = sc["force_deny_pattern"]
                else:
                    dec = evaluate_action_rule(catalog, rule, sc["ctx"], fx.principals[actor_key])
                    expect_allowed = dec.allowed
                    pattern = dec.pattern
                bind_probe = (not expect_allowed) and (not is_forced)
                tag = "ALLOW" if expect_allowed else f"DENY:{pattern}"
                cases.append(
                    HttpCase(
                        case_id=f"DR:{rid}:{sc['suffix']}:{tag}:{actor_key}",
                        group="dedicated_read",
                        target_id=rid,
                        pattern=pattern,
                        actor=actor_key,
                        method=dr["method"],
                        path=sc["path"],
                        expect_allowed=expect_allowed,
                        body=sc.get("body"),
                        headers=sc.get("headers") or {},
                        idor_kind=sc.get("idor_kind", "") if bind_probe else "",
                        idor_resource_id=sc.get("idor_id", "") if bind_probe else "",
                        idor_witness=sc.get("witness", "") if bind_probe else "",
                        branch=sc["ctx"].branch,
                        is_forced_deny=is_forced,
                        allowed_deny_statuses=sc.get("allowed_deny_statuses", ()),
                        expected_error_code=sc.get("expected_error_code", ""),
                        note=sc.get("note", ""),
                    )
                )
    return cases


def build_all_cases(matrix: dict[str, Any], fx: AccessFixtures) -> list[HttpCase]:
    """基于 matrix.yaml 全量生成正向与越权 HTTP 测试用例。"""
    catalog = build_permission_lookup(matrix)
    cases: list[HttpCase] = []
    cases.extend(_build_command_cases(matrix, catalog, fx))
    cases.extend(_build_dedicated_write_cases(matrix, catalog, fx))
    cases.extend(_build_read_view_cases(matrix, catalog, fx))
    cases.extend(_build_dedicated_read_cases(matrix, catalog, fx))
    return cases
