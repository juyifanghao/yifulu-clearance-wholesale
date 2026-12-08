#!/usr/bin/env python3
"""权限矩阵覆盖门禁模块（阶段 0 · access-matrix）。

集中维护角色分权集合、双人复核/防提权/回执 AuthMode（区分前置鉴权与已提交复核）
以及权限共现区分度门禁，供 run_access_tests.py 统一调用。
"""
from __future__ import annotations

from collections import Counter
from itertools import combinations
from typing import Any

from fixtures import AccessFixtures
from policy_engine import build_permission_lookup

MAKER_CHECKER_ERROR_CODES = {
    "MAKER_CHECKER_REQUIRED",
    "SELF_APPROVAL_FORBIDDEN",
    "SELF_ARBITRATION_FORBIDDEN",
    "SELF_DISABLE_FORBIDDEN",
    "SELF_ROLE_BINDING_FORBIDDEN",
}
PRIVILEGE_ESCALATION_ERROR_CODE = "PRIVILEGE_ESCALATION_FORBIDDEN"
PRIVILEGE_ESCALATION_REQUIRED_CMDS = ("ROLE_CREATE", "ROLE_UPDATE", "ROLE_BINDING", "MERCHANT_MEMBER")

MERCHANT_SINGLE_PERM_ACTORS = (
    "merchant_x_clearance_create_only",
    "merchant_x_clearance_only",
    "merchant_x_wholesale_create_only",
    "merchant_x_wholesale_edit_only",
    "merchant_x_inv_only",
    "merchant_x_inv_adjust_only",
    "merchant_x_quote_read_only",
    "merchant_x_quote_reply_only",
    "merchant_x_order_read_only",
    "merchant_x_ship_only",
    "merchant_x_pickup_verify_only",
    "merchant_x_aftersales_read_only",
    "merchant_x_as_review_only",
    "merchant_x_refund_request_only",
    "merchant_x_staff_only",
    "merchant_x_shop_edit_only",
)
PLATFORM_SINGLE_PERM_ACTORS = (
    "platform_merchant_review_only",
    "platform_clearance_only",
    "platform_wholesale_only",
    "platform_catalog_only",
    "platform_order_read_only",
    "platform_aftersales_decide_only",
    "platform_payment_verify_only",
    "platform_recon_only",
    "platform_role_mgr",
    "platform_auditor",
)
NON_OWNER_MERCHANT_X_ACTORS = {
    "merchant_x_catalog",
    "merchant_x_fulfillment",
    "merchant_x_aftersales",
    "merchant_x_staff_mgr",
    *MERCHANT_SINGLE_PERM_ACTORS,
}
NON_ADMIN_PLATFORM_ACTORS = {
    "platform_reviewer",
    "platform_finance",
    "platform_support",
    *PLATFORM_SINGLE_PERM_ACTORS,
}
RECEIPT_AUTH_MODE_TO_HTTP_CMD = {
    "SELF": "order.place",
    "PLATFORM_ADMIN": "platform.roles",
    "PLATFORM_ANY": "payment.verifyBank",
    "MERCHANT_ANY": "shipment.create",
    "SUPPLIER_MEMBER": "dispatch.ship",
    "OWNER_OR_MERCHANT_ANY": "appointment.cancel",
    "MERCHANT_OR_PLATFORM": "refund.request",
    "MERCHANT_OR_SUPPLIER": "shipment.correctTracking",
    "ROLE_SCOPE": "role.create",
    "LISTING_REVIEW": "listing.review",
    "LISTING_SUSPEND": "listing.suspend",
    "LISTING_RESUBMIT": "listing.resubmit",
    "EVIDENCE": "evidence.upload",
}
RECEIPT_COMMITTED_SCENARIO_BY_MODE = {
    "SELF": "SCENARIO:RECEIPT_COMMITTED_SELF_BOUNDARY",
    "PLATFORM_ADMIN": "SCENARIO:RECEIPT_COMMITTED_PLATFORM_ADMIN",
    "PLATFORM_ANY": "SCENARIO:RECEIPT_COMMITTED_PLATFORM_ANY",
    "MERCHANT_ANY": "SCENARIO:RECEIPT_COMMITTED_AUTHORITY_MULTI_MERCHANT_REVOKE",
    "SUPPLIER_MEMBER": "SCENARIO:RECEIPT_COMMITTED_SUPPLIER_MEMBER",
    "OWNER_OR_MERCHANT_ANY": "SCENARIO:RECEIPT_COMMITTED_OWNER_OR_MERCHANT_ANY",
    "MERCHANT_OR_PLATFORM": "SCENARIO:RECEIPT_COMMITTED_MERCHANT_OR_PLATFORM",
    "MERCHANT_OR_SUPPLIER": "SCENARIO:RECEIPT_COMMITTED_MERCHANT_OR_SUPPLIER",
    "ROLE_SCOPE": "SCENARIO:RECEIPT_COMMITTED_ROLE_SCOPE",
    "LISTING_REVIEW": "SCENARIO:RECEIPT_COMMITTED_LISTING_REVIEW",
    "LISTING_SUSPEND": "SCENARIO:RECEIPT_COMMITTED_LISTING_SUSPEND",
    "LISTING_RESUBMIT": "SCENARIO:RECEIPT_COMMITTED_LISTING_RESUBMIT",
    "EVIDENCE": "SCENARIO:RECEIPT_EVIDENCE_COMMITTED_AUTHORITY",
}
# 显式豁免的历史/超时异常前置态命令：AfterSalesCases.java:340 先校验 ORDER_NOT_PAYMENT_EXCEPTION 后再执行 341 行 MAKER_CHECKER_REQUIRED
MAKER_CHECKER_STATE_PRECOND_EXEMPT = {"PAYMENT_REVERSE_LATE"}


def _fail_gate(case_id: str, target: str, branch: str, path: str, error_code: str, detail: str) -> dict[str, Any]:
    return {
        "caseId": case_id,
        "group": "coverage_gate",
        "target": target,
        "branch": branch,
        "pattern": "coverage_gate",
        "actor": "system",
        "method": "GATE",
        "path": path,
        "expectAllowed": True,
        "verdict": "FAIL",
        "status": None,
        "errorCode": error_code,
        "mcDimensions": [],
        "detail": detail,
    }


def evaluate_coverage_gates(
    matrix: dict[str, Any],
    fx: AccessFixtures,
    records: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """执行全部覆盖与隔离门禁，返回新增失败门禁记录及汇总统计字段。"""
    gate_failures: list[dict[str, Any]] = []
    catalog = build_permission_lookup(matrix)
    mx = fx.ids["merchant_x_id"]

    # 1. 身份模型一致性门禁
    declared_principals = set((matrix.get("principals") or {}).keys())
    runtime_principals = set(fx.principals.keys())
    missing_in_matrix = sorted(runtime_principals - declared_principals)
    missing_in_runtime = sorted(declared_principals - runtime_principals)
    if missing_in_matrix or missing_in_runtime:
        gate_failures.append(
            _fail_gate(
                "GATE:PRINCIPALS_SYNC",
                "principals",
                "",
                "matrix://principals",
                "PRINCIPALS_DRIFT",
                f"matrix.yaml principals 与运行时夹具漂移: matrix缺失={missing_in_matrix}, 运行时缺失={missing_in_runtime}",
            )
        )

    # 2. 权限共现区分度门禁（杜绝预设角色捆绑或零非管理员持权导致守卫死代码）
    plat_perm_map: dict[str, str] = dict((matrix.get("permissionCatalog") or {}).get("platform") or {})
    mer_perm_map: dict[str, str] = dict((matrix.get("permissionCatalog") or {}).get("merchant") or {})
    non_admin_plat_sets = [fx.principals[a].platform_permissions for a in NON_ADMIN_PLATFORM_ACTORS if a in fx.principals]
    non_owner_mer_sets = [
        fx.principals[a].merchant_permissions.get(mx, set())
        for a in NON_OWNER_MERCHANT_X_ACTORS
        if a in fx.principals
    ]
    all_plat_sets = [pr.platform_permissions for pr in fx.principals.values()]

    distinction_failures: list[str] = []
    for pname, pval in sorted(plat_perm_map.items()):
        if not any(pval in s for s in non_admin_plat_sets):
            distinction_failures.append(f"platform_no_non_admin:{pname}")
    for (n1, v1), (n2, v2) in combinations(sorted(plat_perm_map.items()), 2):
        if not any((v1 in s) != (v2 in s) for s in all_plat_sets):
            distinction_failures.append(f"platform_bundled:{n1}<->{n2}")
    for mname, mval in sorted(mer_perm_map.items()):
        if not any(mval in s for s in non_owner_mer_sets):
            distinction_failures.append(f"merchant_no_non_owner:{mname}")
    for (n1, v1), (n2, v2) in combinations(sorted(mer_perm_map.items()), 2):
        if not any((v1 in s) != (v2 in s) for s in non_owner_mer_sets):
            distinction_failures.append(f"merchant_bundled:{n1}<->{n2}")

    plat_pairs_total = len(plat_perm_map) * (len(plat_perm_map) - 1) // 2
    mer_pairs_total = len(mer_perm_map) * (len(mer_perm_map) - 1) // 2
    distinction_total = len(plat_perm_map) + plat_pairs_total + len(mer_perm_map) + mer_pairs_total
    for df in distinction_failures:
        gate_failures.append(
            _fail_gate(
                f"GATE:PERMISSION_DISTINCTION:{df}",
                "permissionCatalog",
                df,
                f"matrix://permissionDistinction/{df}",
                "BUNDLED_OR_DEAD_PERMISSION",
                f"权限共现区分度门禁失败：{df}（无非超管/非店主独立区分主体）",
            )
        )

    # 2b. 端点级权限删减（DROP）与互换/扩权（SWAP）门禁：逐条核验每个含 platform_permission/merchant_permission 的已执行端点
    endpoint_perm_units: list[tuple[str, str, str, str, str, str, list[str]]] = []
    for section, grp in (("commands", "command"), ("dedicatedWrites", "dedicated_write"), ("dedicatedReads", "dedicated_read")):
        for entry in matrix.get(section, []):
            tid = entry["id"]
            branches = entry.get("branches") or {"": entry}
            for bn, brule in branches.items():
                scopes = brule.get("allowedScopes") or []
                perms = brule.get("permissions") or []
                p_consts = [p for p in perms if p in plat_perm_map]
                m_consts = [p for p in perms if p in mer_perm_map]
                if "platform_permission" in scopes and p_consts:
                    lbl = f"{grp}:{tid}.{bn}:platform" if bn else f"{grp}:{tid}:platform"
                    endpoint_perm_units.append((lbl, grp, tid, bn, "", "platform", p_consts))
                if "merchant_permission" in scopes and m_consts:
                    lbl = f"{grp}:{tid}.{bn}:merchant" if bn else f"{grp}:{tid}:merchant"
                    endpoint_perm_units.append((lbl, grp, tid, bn, "", "merchant", m_consts))
    for rv in matrix.get("readViews", []):
        v = rv["view"]
        m_consts = [p for p in (rv.get("merchantPermissions") or []) if p in mer_perm_map]
        if m_consts and not rv.get("merchantResourceBlocked"):
            endpoint_perm_units.append((f"read_list:{v}:merchant", "read_list", v, "", "scope=merchant", "merchant", m_consts))
            endpoint_perm_units.append((f"read_resource:{v}:merchant", "read_resource", v, "", "", "merchant", m_consts))
        pl_consts = [p for p in (rv.get("platformListPermissions") or []) if p in plat_perm_map]
        if pl_consts:
            endpoint_perm_units.append((f"read_list:{v}:platform", "read_list", v, "", "scope=platform", "platform", pl_consts))
        pr_consts = [p for p in (rv.get("platformResourcePermissions") or []) if p in plat_perm_map]
        if pr_consts:
            endpoint_perm_units.append((f"read_resource:{v}:platform", "read_resource", v, "", "", "platform", pr_consts))

    ep_dist_failures: list[str] = []
    ep_dist_total = 0
    for lbl, grp, tid, bn, pfilter, skind, declared_consts in endpoint_perm_units:
        ep_dist_total += 1
        scope_map = plat_perm_map if skind == "platform" else mer_perm_map
        actors_pool = NON_ADMIN_PLATFORM_ACTORS if skind == "platform" else NON_OWNER_MERCHANT_X_ACTORS
        declared_vals = {scope_map[p] for p in declared_consts}
        ep_recs = [
            r
            for r in records
            if r["group"] == grp
            and r["target"] == tid
            and (not bn or r.get("branch", "") == bn)
            and (not pfilter or pfilter in r["path"])
            and r["actor"] in actors_pool
            and r["verdict"] == "PASS"
        ]
        def _held(a: str) -> set[str]:
            return fx.principals[a].platform_permissions if skind == "platform" else fx.principals[a].merchant_permissions.get(mx, set())

        allow_sets = [_held(r["actor"]) for r in ep_recs if r["expectAllowed"]]
        deny_sets = [
            _held(r["actor"])
            for r in ep_recs
            if (not r["expectAllowed"]) and r["pattern"] not in ("maker_checker", "privilege_escalation")
        ]
        missing_drops: list[str] = []
        missing_swaps: list[str] = []
        non_declared = [(qn, qv) for qn, qv in sorted(scope_map.items()) if qn not in declared_consts]
        for pn in sorted(declared_consts):
            pv = scope_map[pn]
            if not any((s & declared_vals) == {pv} for s in allow_sets):
                missing_drops.append(pn)
            for qn, qv in non_declared:
                allow_dist = any((pv in s) and (qv not in s) for s in allow_sets)
                deny_dist = any(qv in s for s in deny_sets)
                if not (allow_dist and deny_dist):
                    missing_swaps.append(f"{pn}->{qn}(allow={allow_dist},deny={deny_dist})")
        if missing_drops or missing_swaps:
            ep_dist_failures.append(lbl)
            gate_failures.append(
                _fail_gate(
                    f"GATE:PERMISSION_DISTINCTION:ENDPOINT:{lbl}",
                    tid,
                    bn,
                    f"matrix://endpointPermissionDistinction/{lbl}",
                    "ENDPOINT_PERMISSION_DROP_OR_SWAP",
                    f"端点级权限区分度门禁失败 {lbl}: 缺独立ALLOW防删减={missing_drops[:4]}, 缺防互换/扩权={missing_swaps[:4]}",
                )
            )

    # 3. 全部分支覆盖门禁
    declared_branches: list[tuple[str, str]] = []
    for section in ("commands", "dedicatedWrites", "dedicatedReads"):
        for entry in matrix.get(section, []):
            for bname in (entry.get("branches") or {}):
                declared_branches.append((entry["id"], bname))
    covered_branches = {(r["target"], r.get("branch", "")) for r in records if r.get("branch")}
    uncovered_branches = [f"{tid}.{bn}" for tid, bn in declared_branches if (tid, bn) not in covered_branches]
    for ub in uncovered_branches:
        tid, bn = ub.split(".", 1)
        gate_failures.append(
            _fail_gate(
                f"GATE:BRANCH_COVERAGE:{ub}",
                tid,
                bn,
                f"matrix://branches/{ub}",
                "UNCOVERED_MATRIX_BRANCH",
                f"matrix.yaml 声明的分支 {ub} 命中 0 条用例（死分支），触发分支覆盖门禁失败",
            )
        )

    # 4. 双人复核/自审覆盖门禁
    required_mc_rules: list[str] = []
    required_mc_dims: list[tuple[str, str, str]] = []
    for section in ("commands", "dedicatedWrites"):
        for entry in matrix.get(section, []):
            if not entry.get("makerChecker") or entry["id"] in MAKER_CHECKER_STATE_PRECOND_EXEMPT:
                continue
            required_mc_rules.append(entry["id"])
            branches = entry.get("branches") or {}
            if branches:
                for bname, brule in branches.items():
                    for dim in brule.get("makerCheckerExcludes") or []:
                        required_mc_dims.append((entry["id"], bname, dim))
            else:
                for dim in entry.get("makerCheckerExcludes") or []:
                    required_mc_dims.append((entry["id"], "", dim))

    mc_hit_rules = {r["target"] for r in records if r["pattern"] == "maker_checker" and r["verdict"] == "PASS"}
    uncovered_mc_rules = [rid for rid in required_mc_rules if rid not in mc_hit_rules]
    for umc in uncovered_mc_rules:
        gate_failures.append(
            _fail_gate(
                f"GATE:MAKER_CHECKER_COVERAGE:{umc}",
                umc,
                "",
                f"matrix://makerChecker/{umc}",
                "UNCOVERED_MAKER_CHECKER_RULE",
                f"matrix.yaml 声明 makerChecker=true 的规则 {umc} 命中 0 条有效 maker_checker 用例",
            )
        )

    mc_hit_isolated_dims = {
        (r["target"], r.get("branch", ""), r["mcDimensions"][0])
        for r in records
        if r["pattern"] == "maker_checker" and r["verdict"] == "PASS" and len(r.get("mcDimensions") or []) == 1
    }
    uncovered_mc_dims: list[str] = []
    for tid, bn, dim in required_mc_dims:
        if (tid, bn, dim) not in mc_hit_isolated_dims:
            label = f"{tid}.{bn}:{dim}" if bn else f"{tid}:{dim}"
            uncovered_mc_dims.append(label)
            gate_failures.append(
                _fail_gate(
                    f"GATE:MAKER_CHECKER_DIM:{label}",
                    tid,
                    bn,
                    f"matrix://makerCheckerDim/{label}",
                    "UNCOVERED_MAKER_CHECKER_DIMENSION",
                    f"双人复核规则 {label} 缺少独立单维度隔离用例（len(mcDimensions)==1）",
                )
            )

    mc_codes = dict(Counter(r["errorCode"] for r in records if r["pattern"] == "maker_checker" and r["verdict"] == "PASS"))
    for mcode in sorted(MAKER_CHECKER_ERROR_CODES - set(mc_codes.keys())):
        gate_failures.append(
            _fail_gate(
                f"GATE:MAKER_CHECKER_CODE:{mcode}",
                mcode,
                "",
                f"matrix://makerCheckerCode/{mcode}",
                "UNCOVERED_MAKER_CHECKER_CODE",
                f"双人复核/自审专属错误码 {mcode} 在本轮执行中命中 0 次",
            )
        )

    # 5. 商家非店主子集防提权门禁
    esc_hit_cmds = {
        r["target"]
        for r in records
        if r["pattern"] == "privilege_escalation" and r["verdict"] == "PASS" and r["errorCode"] == PRIVILEGE_ESCALATION_ERROR_CODE
    }
    uncovered_esc_cmds = [cid for cid in PRIVILEGE_ESCALATION_REQUIRED_CMDS if cid not in esc_hit_cmds]
    for uesc in uncovered_esc_cmds:
        gate_failures.append(
            _fail_gate(
                f"GATE:PRIVILEGE_ESCALATION:{uesc}",
                uesc,
                "",
                f"matrix://privilegeEscalation/{uesc}",
                "UNCOVERED_PRIVILEGE_ESCALATION_GUARD",
                f"RBAC 命令 {uesc} 缺少非店主超子集赋权拒绝（403 PRIVILEGE_ESCALATION_FORBIDDEN）用例",
            )
        )

    # 6. 写链路商家非店主跨岗位隔离门禁
    merchant_perm_ops: list[tuple[str, str]] = []
    for section in ("commands", "dedicatedWrites"):
        for entry in matrix.get(section, []):
            branches = entry.get("branches") or {}
            if branches:
                for bname, brule in branches.items():
                    if "merchant_permission" in (brule.get("allowedScopes") or []):
                        merchant_perm_ops.append((entry["id"], bname))
            elif "merchant_permission" in (entry.get("allowedScopes") or []):
                merchant_perm_ops.append((entry["id"], ""))

    uncovered_mer_ops: list[str] = []
    for tid, bn in merchant_perm_ops:
        matching = [
            r
            for r in records
            if r["target"] == tid
            and (not bn or r.get("branch", "") == bn)
            and r["actor"] in NON_OWNER_MERCHANT_X_ACTORS
            and r["verdict"] == "PASS"
        ]
        has_allow = any(r["expectAllowed"] for r in matching)
        has_deny = any((not r["expectAllowed"]) and r["pattern"] not in ("maker_checker", "privilege_escalation") for r in matching)
        if not (has_allow and has_deny):
            label = f"{tid}.{bn}" if bn else tid
            uncovered_mer_ops.append(label)
            gate_failures.append(
                _fail_gate(
                    f"GATE:MERCHANT_ROLE_SEPARATION:{label}",
                    tid,
                    bn,
                    f"matrix://merchantRoleSeparation/{label}",
                    "UNCOVERED_MERCHANT_ROLE_SEPARATION",
                    f"merchant_permission 写操作 {label} 缺少非店主商家岗位对照 (non_owner_allow={has_allow}, non_owner_deny={has_deny})",
                )
            )

    # 7. 写链路平台角色分权门禁
    write_plat_actors = NON_ADMIN_PLATFORM_ACTORS | {"platform_finance_2"}
    write_plat_ops: list[tuple[str, str, bool, bool]] = []
    for section in ("commands", "dedicatedWrites"):
        for entry in matrix.get(section, []):
            branches = entry.get("branches") or {"": entry}
            for bname, brule in branches.items():
                scopes = brule.get("allowedScopes") or []
                if "platform_permission" not in scopes and "platform_role" not in scopes:
                    continue
                perms = brule.get("permissions") or []
                if "platform_permission" in scopes:
                    p_vals = {catalog[p] for p in perms if p in catalog and p.startswith("PLATFORM_")}
                    need_allow = any(fx.principals[a].platform_permissions & p_vals for a in write_plat_actors)
                    need_deny = any(not (fx.principals[a].platform_permissions & p_vals) for a in write_plat_actors)
                else:
                    need_allow = False
                    need_deny = True
                write_plat_ops.append((entry["id"], bname, need_allow, need_deny))

    uncovered_write_plat: list[str] = []
    for tid, bn, need_allow, need_deny in write_plat_ops:
        matching = [
            r
            for r in records
            if r["target"] == tid
            and (not bn or r.get("branch", "") == bn)
            and r["actor"] in write_plat_actors
            and r["verdict"] == "PASS"
        ]
        has_allow = any(r["expectAllowed"] for r in matching)
        has_deny = any((not r["expectAllowed"]) and r["pattern"] != "maker_checker" for r in matching)
        if (need_allow and not has_allow) or (need_deny and not has_deny):
            label = f"{tid}.{bn}" if bn else tid
            uncovered_write_plat.append(label)
            gate_failures.append(
                _fail_gate(
                    f"GATE:WRITE_PLATFORM_ROLE:{label}",
                    tid,
                    bn,
                    f"matrix://writePlatformRole/{label}",
                    "UNCOVERED_WRITE_PLATFORM_ROLE",
                    f"平台写操作 {label} 缺少非管理员平台角色分权对照 (need_allow={need_allow}/got={has_allow}, need_deny={need_deny}/got={has_deny})",
                )
            )

    # 8. 读链路角色隔离门禁
    all_mer_perm_vals = set(mer_perm_map.values())
    read_role_checks_total = 0
    uncovered_read_roles: list[str] = []

    def _check_read_role_pair(
        gate_prefix: str,
        group: str,
        target: str,
        branch: str,
        actors: set[str],
        need_allow: bool,
        need_deny: bool,
        path_filter: str = "",
    ) -> None:
        nonlocal read_role_checks_total
        read_role_checks_total += 1
        matching = [
            r
            for r in records
            if r["group"] == group
            and r["target"] == target
            and (not branch or r.get("branch", "") == branch)
            and (not path_filter or path_filter in r["path"])
            and r["actor"] in actors
            and r["verdict"] == "PASS"
        ]
        has_allow = any(r["expectAllowed"] for r in matching)
        has_deny = any(not r["expectAllowed"] for r in matching)
        if (need_allow and not has_allow) or (need_deny and not has_deny):
            label = f"{group}:{target}.{branch}" if branch else f"{group}:{target}"
            uncovered_read_roles.append(f"{gate_prefix}:{label}")
            gate_failures.append(
                _fail_gate(
                    f"GATE:{gate_prefix}:{label}",
                    target,
                    branch,
                    f"matrix://{gate_prefix}/{label}",
                    "UNCOVERED_READ_ROLE_SEPARATION",
                    f"读链路 {label} 缺少分权角色对照 (need_allow={need_allow}/got={has_allow}, need_deny={need_deny}/got={has_deny})",
                )
            )

    for rv in matrix.get("readViews", []):
        v = rv["view"]
        if rv.get("merchantPermissions") and not rv.get("merchantResourceBlocked"):
            _check_read_role_pair("READ_MERCHANT_ROLE", "read_list", v, "", NON_OWNER_MERCHANT_X_ACTORS, True, True, "scope=merchant")
            _check_read_role_pair("READ_MERCHANT_ROLE", "read_resource", v, "", NON_OWNER_MERCHANT_X_ACTORS, True, True)
        for grp, perm_field, pfilter in (
            ("read_list", "platformListPermissions", "scope=platform"),
            ("read_resource", "platformResourcePermissions", ""),
        ):
            p_vals = {catalog[p] for p in (rv.get(perm_field) or []) if p in catalog}
            if not p_vals:
                continue
            exp_allow = any(fx.principals[a].platform_permissions & p_vals for a in NON_ADMIN_PLATFORM_ACTORS)
            exp_deny = any(not (fx.principals[a].platform_permissions & p_vals) for a in NON_ADMIN_PLATFORM_ACTORS)
            _check_read_role_pair("READ_PLATFORM_ROLE", grp, v, "", NON_ADMIN_PLATFORM_ACTORS, exp_allow, exp_deny, pfilter)

    for dr in matrix.get("dedicatedReads", []):
        rid = dr["id"]
        branches = dr.get("branches") or {"": dr}
        for bn, brule in branches.items():
            scopes = brule.get("allowedScopes") or []
            perms = brule.get("permissions") or []
            if "merchant_permission" in scopes:
                m_vals = {catalog[p] for p in perms if p in catalog and p.startswith("MERCHANT_")}
                need_deny = bool(m_vals) and m_vals < all_mer_perm_vals
                _check_read_role_pair("READ_MERCHANT_ROLE", "dedicated_read", rid, bn, NON_OWNER_MERCHANT_X_ACTORS, True, need_deny)
            if "platform_permission" in scopes:
                p_vals = {catalog[p] for p in perms if p in catalog and p.startswith("PLATFORM_")}
                if p_vals:
                    exp_allow = any(fx.principals[a].platform_permissions & p_vals for a in NON_ADMIN_PLATFORM_ACTORS)
                    exp_deny = any(not (fx.principals[a].platform_permissions & p_vals) for a in NON_ADMIN_PLATFORM_ACTORS)
                    _check_read_role_pair("READ_PLATFORM_ROLE", "dedicated_read", rid, bn, NON_ADMIN_PLATFORM_ACTORS, exp_allow, exp_deny)

    # 9. 命令回执 AuthMode 双口径全覆盖门禁：区分前置鉴权 (preCheckAuthority) 与已提交复核 (verifyCommittedAuthority)
    receipt_rule = next((dr for dr in matrix.get("dedicatedReads", []) if dr["id"] == "GET_COMMAND_RECEIPTS"), {})
    declared_auth_modes = list(receipt_rule.get("authModes") or [])
    uncovered_precheck_modes: list[str] = []
    uncovered_committed_modes: list[str] = []
    passed_case_ids = {r["caseId"] for r in records if r["verdict"] == "PASS"}
    for am in declared_auth_modes:
        http_cmd = RECEIPT_AUTH_MODE_TO_HTTP_CMD.get(am, "")
        has_precheck = bool(http_cmd) and any(
            r["group"] == "dedicated_read"
            and r["target"] == "GET_COMMAND_RECEIPTS"
            and f"command={http_cmd}&" in r["path"]
            and r["verdict"] == "PASS"
            for r in records
        )
        if not has_precheck:
            uncovered_precheck_modes.append(am)
            gate_failures.append(
                _fail_gate(
                    f"GATE:RECEIPT_PRECHECK_AUTH_MODE:{am}",
                    "GET_COMMAND_RECEIPTS",
                    am,
                    f"matrix://receiptPreCheckAuthModes/{am}",
                    "UNCOVERED_RECEIPT_PRECHECK_AUTH_MODE",
                    f"GET_COMMAND_RECEIPTS 前置鉴权 AuthMode={am} 缺少有效黑盒用例 (cmd={http_cmd})",
                )
            )
        committed_cid = RECEIPT_COMMITTED_SCENARIO_BY_MODE.get(am, "")
        has_committed = bool(committed_cid) and committed_cid in passed_case_ids
        if not has_committed:
            uncovered_committed_modes.append(am)
            gate_failures.append(
                _fail_gate(
                    f"GATE:RECEIPT_COMMITTED_AUTH_MODE:{am}",
                    "GET_COMMAND_RECEIPTS",
                    am,
                    f"matrix://receiptCommittedAuthModes/{am}",
                    "UNCOVERED_RECEIPT_COMMITTED_AUTH_MODE",
                    f"GET_COMMAND_RECEIPTS 已提交二次复核 AuthMode={am} 缺少有效专项用例 ({committed_cid})",
                )
            )

    summary = {
        "makerCheckerCodes": mc_codes,
        "makerCheckerRulesCovered": len(required_mc_rules) - len(uncovered_mc_rules),
        "makerCheckerRulesRequired": len(required_mc_rules),
        "makerCheckerDimsCovered": len(required_mc_dims) - len(uncovered_mc_dims),
        "makerCheckerDimsRequired": len(required_mc_dims),
        "uncoveredMakerCheckerDims": uncovered_mc_dims,
        "makerCheckerRulesExempt": sorted(MAKER_CHECKER_STATE_PRECOND_EXEMPT),
        "privilegeEscalationCovered": len(PRIVILEGE_ESCALATION_REQUIRED_CMDS) - len(uncovered_esc_cmds),
        "privilegeEscalationRequired": len(PRIVILEGE_ESCALATION_REQUIRED_CMDS),
        "branchesCovered": len(declared_branches) - len(uncovered_branches),
        "branchesTotal": len(declared_branches),
        "uncoveredBranches": uncovered_branches,
        "merchantRoleOpsCovered": len(merchant_perm_ops) - len(uncovered_mer_ops),
        "merchantRoleOpsTotal": len(merchant_perm_ops),
        "uncoveredMerchantRoleOps": uncovered_mer_ops,
        "writePlatformRoleOpsCovered": len(write_plat_ops) - len(uncovered_write_plat),
        "writePlatformRoleOpsTotal": len(write_plat_ops),
        "uncoveredWritePlatformRoleOps": uncovered_write_plat,
        "readRoleChecksCovered": read_role_checks_total - len(uncovered_read_roles),
        "readRoleChecksTotal": read_role_checks_total,
        "uncoveredReadRoleChecks": uncovered_read_roles,
        "permissionDistinctionPassed": distinction_total - len(distinction_failures),
        "permissionDistinctionTotal": distinction_total,
        "permissionDistinctionFailures": distinction_failures,
        "endpointPermDistinctionPassed": ep_dist_total - len(ep_dist_failures),
        "endpointPermDistinctionTotal": ep_dist_total,
        "endpointPermDistinctionFailures": ep_dist_failures,
        "receiptPreCheckAuthModesCovered": len(declared_auth_modes) - len(uncovered_precheck_modes),
        "receiptCommittedAuthModesCovered": len(declared_auth_modes) - len(uncovered_committed_modes),
        "receiptAuthModesCovered": len(declared_auth_modes) - len(set(uncovered_precheck_modes) | set(uncovered_committed_modes)),
        "receiptAuthModesTotal": len(declared_auth_modes),
        "uncoveredReceiptPreCheckAuthModes": uncovered_precheck_modes,
        "uncoveredReceiptCommittedAuthModes": uncovered_committed_modes,
    }
    return gate_failures, summary
