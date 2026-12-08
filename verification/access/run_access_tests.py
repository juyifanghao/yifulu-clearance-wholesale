#!/usr/bin/env python3
"""易富路 B2B 权限矩阵黑盒测试执行器（阶段 0 · access-matrix）。

模块划分：
- policy_engine.py：由 spec/access/matrix.yaml 驱动实时推导预期；
- case_builder.py / command_specs.py：生成全量正向与越权 HTTP 用例；
- security_scenarios.py：跨步骤专项安全不变式（重放、脱敏、看板裁剪、行隔离、全 13 类回执二次复核、吊销）；
- coverage_gates.py：全维度覆盖、分权隔离、权限共现区分度与回执双口径门禁；
- run_access_tests.py：单用例执行、fail-closed IDOR/404 存在性构造自检与报告输出。
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sys
from typing import Any
import urllib.parse
import uuid
import yaml

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

THIS_DIR = Path(__file__).resolve().parent
if str(THIS_DIR) not in sys.path:
    sys.path.insert(0, str(THIS_DIR))

from case_builder import HttpCase, build_all_cases
from coverage_gates import (
    MAKER_CHECKER_ERROR_CODES,
    PRIVILEGE_ESCALATION_ERROR_CODE,
    evaluate_coverage_gates,
)
from fixtures import AccessFixtures, build_fixtures
from http_client import (
    BlackBoxClient,
    DEFAULT_DATA_ROOT,
    DEFAULT_PORT,
    IsolatedLocalServer,
    ROOT,
    find_leaked_markers,
)
from security_scenarios import run_special_security_scenarios
from validate_matrix import MATRIX_PATH, validate as validate_matrix

AUTH_DENY_STATUSES = {401, 403, 404}
POSITIVE_ALLOWED_STATUSES = {200, 409, 422}
IDOR_PATTERNS = {"cross_buyer", "cross_merchant", "cross_supplier"}
DEFAULT_OUT = ROOT / "verification" / "results" / "access-matrix-report.json"


def _extract_actual_target_id(case: HttpCase) -> str:
    """从真实 HTTP 路径或请求体中提取被访问的目标资源 ID，避免与声明的 idor_resource_id 脱节。"""
    path_only, _, query_str = case.path.partition("?")
    if case.method == "GET":
        for pattern in (
            r"^/api/resources/[^/]+/([^/]+)$",
            r"^/api/pickup-code/([^/]+)$",
            r"^/api/orders/([^/]+)/aftersales-pools$",
            r"^/api/shipments/([^/]+)/tracking$",
            r"^/api/evidence/([^/]+)$",
            r"^/api/order-media/([^/]+)/[^/]+$",
        ):
            m = re.match(pattern, path_only)
            if m:
                return m.group(1)
    if query_str:
        qs = urllib.parse.parse_qs(query_str)
        if "merchantId" in qs and qs["merchantId"]:
            return qs["merchantId"][0]
    if isinstance(case.body, dict) and case.body.get("merchantId"):
        return str(case.body["merchantId"])
    return case.idor_resource_id


def _extract_dto_ownership(kind: str, data: dict[str, Any]) -> tuple[str, str, str]:
    """按各资源响应 DTO 的精确字段名提取 (owner_user_id, merchant_id, supplier_id)。"""
    if kind == "merchants":
        return str(data.get("ownerId") or ""), str(data.get("id") or ""), ""
    if kind == "roles":
        mid = str(data.get("scopeId") or "") if data.get("scopeType") == "MERCHANT" else ""
        return "", mid, ""
    if kind == "roleBindings":
        mid = str(data.get("scopeId") or "") if data.get("scopeType") == "MERCHANT" else ""
        return str(data.get("ownerId") or ""), mid, ""
    if kind == "suppliers":
        return "", str(data.get("merchantId") or ""), str(data.get("id") or "")
    if kind == "wechatShipping":
        return str(data.get("buyerUserId") or ""), str(data.get("merchantId") or ""), ""
    return (
        str(data.get("ownerId") or ""),
        str(data.get("merchantId") or ""),
        str(data.get("supplierId") or ""),
    )


def _check_owner_conflict(
    case: HttpCase,
    target_id: str,
    owner_uid: str,
    merchant_id: str,
    supplier_id: str,
    fx: AccessFixtures,
    source_label: str,
) -> str | None:
    actor = fx.principals[case.actor]
    if case.pattern == "cross_buyer" and owner_uid and owner_uid == actor.user_id:
        return (
            f"用例构造无效（{source_label}）：cross_buyer 越权读目标 {case.idor_kind}/{target_id} "
            f"的实际归属者即为当前操作者本人 ({actor.key}/{actor.user_id})，未构成跨买家越权"
        )
    if case.pattern == "cross_merchant" and merchant_id and merchant_id in actor.merchant_ids:
        return (
            f"用例构造无效（{source_label}）：cross_merchant 越权读目标 {case.idor_kind}/{target_id} "
            f"的实际所属商家 ({merchant_id}) 属于当前操作者本人 ({actor.key})，未构成跨商家越权"
        )
    if case.pattern == "cross_supplier" and supplier_id and supplier_id in actor.supplier_ids:
        return (
            f"用例构造无效（{source_label}）：cross_supplier 越权读目标 {case.idor_kind}/{target_id} "
            f"的实际所属供应商 ({supplier_id}) 属于当前操作者本人 ({actor.key})，未构成跨供应商越权"
        )
    return None


def _verify_resource_existence_probe(
    case: HttpCase,
    fx: AccessFixtures,
    *,
    check_ownership: bool,
) -> str | None:
    """核验负向读用例目标资源真实存在（及可选的非本人归属校验），按 fail-closed 杜绝不存在 ID 假绿。"""
    if not case.idor_kind or not case.idor_resource_id:
        return f"用例构造无效：读否定用例 {case.case_id} ({case.pattern}) 缺少 idor_kind/idor_resource_id 绑定"

    target_id = _extract_actual_target_id(case)
    if not target_id:
        return f"用例构造无效：无法从 {case.path} 解析目标资源 ID"

    if check_ownership:
        owner_meta = fx.resource_owners.get((case.idor_kind, target_id))
        if owner_meta is not None:
            conflict = _check_owner_conflict(
                case, target_id, owner_meta.owner_user_id, owner_meta.merchant_id, owner_meta.supplier_id, fx, "本地归属表"
            )
            if conflict:
                return conflict

    if case.idor_kind != "evidence":
        admin_probe = fx.client.request(
            "GET",
            f"/api/resources/{case.idor_kind}/{target_id}",
            token=fx.token("platform_admin"),
        )
        if admin_probe.status == 404:
            return f"用例构造无效：目标资源 {case.idor_kind}/{target_id} 不存在，404 无法证明鉴权拦截"
        if admin_probe.status != 200 or not isinstance(admin_probe.data, dict):
            return f"用例构造无效：目标资源探针 /api/resources/{case.idor_kind}/{target_id} 异常（HTTP {admin_probe.status}），按 fail-closed 拒判"
        if check_ownership:
            actual_owner, actual_merchant, actual_supplier = _extract_dto_ownership(case.idor_kind, admin_probe.data)
            conflict = _check_owner_conflict(
                case, target_id, actual_owner, actual_merchant, actual_supplier, fx, "服务端DTO探针"
            )
            if conflict:
                return conflict
    else:
        if not case.idor_witness:
            return f"用例构造无效：受保护证据 {case.path} 缺少归属见证人 idor_witness"
        witness_probe = fx.client.request("GET", case.path, token=fx.token(case.idor_witness))
        if witness_probe.status != 200:
            return f"用例构造无效：受保护证据 {case.path} 连归属见证人 {case.idor_witness} 都无法读取（HTTP {witness_probe.status}）"

    return None


def _verify_idor_target_validity(case: HttpCase, fx: AccessFixtures) -> str | None:
    """越权读用例构造有效性前置自检（fail-closed）：杜绝不存在资源 ID 假绿与本人资源 ID 误配。"""
    requires_idor_guard = (
        not case.expect_allowed
        and case.group in ("read_resource", "dedicated_read")
        and case.pattern in IDOR_PATTERNS
    )
    if not requires_idor_guard:
        return None
    return _verify_resource_existence_probe(case, fx, check_ownership=True)


def _run_case(case: HttpCase, fx: AccessFixtures) -> dict[str, Any]:
    if case.skip_reason:
        return {
            "caseId": case.case_id,
            "group": case.group,
            "target": case.target_id,
            "branch": case.branch,
            "pattern": case.pattern,
            "actor": case.actor,
            "method": case.method,
            "path": case.path,
            "expectAllowed": case.expect_allowed,
            "verdict": "SKIPPED_NEEDS_FIXTURE",
            "status": None,
            "errorCode": "",
            "detail": case.skip_reason,
        }

    invalid_reason = _verify_idor_target_validity(case, fx)
    if invalid_reason:
        return {
            "caseId": case.case_id,
            "group": case.group,
            "target": case.target_id,
            "branch": case.branch,
            "pattern": case.pattern,
            "actor": case.actor,
            "method": case.method,
            "path": case.path,
            "expectAllowed": case.expect_allowed,
            "verdict": "INVALID_TEST_CONSTRUCTION",
            "status": None,
            "errorCode": "",
            "detail": invalid_reason,
        }

    token = fx.token(case.actor)
    idem_key = uuid.uuid4().hex if case.use_idempotency_key else None
    res = fx.client.request(
        case.method,
        case.path,
        body=case.body,
        token=token,
        idempotency_key=idem_key,
        headers=case.headers or None,
    )

    if case.expect_allowed:
        if res.status == 200:
            verdict = "PASS"
            detail = f"AUTH_PASSED_HTTP_200 ({case.note})" if case.note else "AUTH_PASSED_HTTP_200"
        elif res.status in POSITIVE_ALLOWED_STATUSES:
            verdict = "PASS"
            detail = f"AUTH_PASSED_BIZ_REJECTED: HTTP {res.status} code={res.error_code}"
        elif res.status in AUTH_DENY_STATUSES:
            verdict = "FAIL"
            detail = f"允许主体被鉴权拒绝: HTTP {res.status} code={res.error_code} body={res.body_text[:200]}"
        else:
            verdict = "FAIL"
            detail = f"允许主体遭遇非预期状态码（禁止400/5xx假绿）: HTTP {res.status} code={res.error_code} body={res.body_text[:200]}"
    elif case.pattern == "maker_checker":
        if res.status != 403 or res.error_code not in MAKER_CHECKER_ERROR_CODES:
            verdict = "FAIL"
            detail = (
                f"maker_checker 用例未命中双人复核/自审专属错误码（期望 403 且 code∈{sorted(MAKER_CHECKER_ERROR_CODES)}）: "
                f"实得 HTTP {res.status} code={res.error_code} body={res.body_text[:200]}"
            )
        else:
            leaks = find_leaked_markers(res, fx.victim_markers)
            verdict = "FAIL" if leaks else "PASS"
            detail = (
                f"被拒响应意外泄漏受害者敏感标记: {leaks}"
                if leaks
                else f"MAKER_CHECKER_ENFORCED: HTTP 403 code={res.error_code} dims={list(case.mc_dimensions)}"
            )
    elif case.pattern == "privilege_escalation":
        if res.status != 403 or res.error_code != PRIVILEGE_ESCALATION_ERROR_CODE:
            verdict = "FAIL"
            detail = (
                f"子集防提权用例未命中 {PRIVILEGE_ESCALATION_ERROR_CODE}（期望 403）: "
                f"实得 HTTP {res.status} code={res.error_code} body={res.body_text[:200]}"
            )
        else:
            leaks = find_leaked_markers(res, fx.victim_markers)
            verdict = "FAIL" if leaks else "PASS"
            detail = (
                f"被拒响应意外泄漏受害者敏感标记: {leaks}"
                if leaks
                else f"PRIVILEGE_ESCALATION_BLOCKED: HTTP 403 code={res.error_code}"
            )
    elif case.pattern == "disabled_account" and not case.allowed_deny_statuses:
        if res.status != 403 or res.error_code != "ACCOUNT_DISABLED":
            verdict = "FAIL"
            detail = (
                f"disabled_account 用例未命中 403 ACCOUNT_DISABLED: "
                f"实得 HTTP {res.status} code={res.error_code} body={res.body_text[:200]}"
            )
        else:
            leaks = find_leaked_markers(res, fx.victim_markers)
            verdict = "FAIL" if leaks else "PASS"
            detail = (
                f"被拒响应意外泄漏受害者敏感标记: {leaks}"
                if leaks
                else f"DISABLED_ACCOUNT_BLOCKED: HTTP 403 code={res.error_code}"
            )
    elif case.pattern == "anonymous" and not case.allowed_deny_statuses:
        if res.status != 401 or res.error_code != "UNAUTHORIZED":
            verdict = "FAIL"
            detail = (
                f"anonymous 路由未命中 401 UNAUTHORIZED（禁止 404 假绿）: "
                f"实得 HTTP {res.status} code={res.error_code} body={res.body_text[:200]}"
            )
        else:
            leaks = find_leaked_markers(res, fx.victim_markers)
            verdict = "FAIL" if leaks else "PASS"
            detail = (
                f"被拒响应意外泄漏受害者敏感标记: {leaks}"
                if leaks
                else f"ANONYMOUS_BLOCKED: HTTP 401 code={res.error_code}"
            )
    else:
        deny_set = set(case.allowed_deny_statuses) if case.allowed_deny_statuses else AUTH_DENY_STATUSES
        if res.status not in deny_set:
            verdict = "FAIL"
            detail = f"越权请求未被 {sorted(deny_set)} 拒绝: HTTP {res.status} code={res.error_code} body={res.body_text[:200]}"
        elif case.expected_error_code and res.error_code != case.expected_error_code:
            verdict = "FAIL"
            detail = (
                f"越权请求未命中预期错误码 {case.expected_error_code}: "
                f"实得 HTTP {res.status} code={res.error_code} body={res.body_text[:200]}"
            )
        else:
            post_404_invalid: str | None = None
            if (
                res.status == 404
                and case.group in ("read_resource", "dedicated_read")
                and not case.is_forced_deny
                and case.pattern not in IDOR_PATTERNS
            ):
                post_404_invalid = _verify_resource_existence_probe(case, fx, check_ownership=False)
            if post_404_invalid:
                verdict = "INVALID_TEST_CONSTRUCTION"
                detail = post_404_invalid
            else:
                leaks = find_leaked_markers(res, fx.victim_markers)
                if leaks:
                    verdict = "FAIL"
                    detail = f"被拒响应（HTTP {res.status}）意外泄漏受害者敏感标记: {leaks}"
                else:
                    verdict = "PASS"
                    suffix = f" ({case.note})" if case.note else ""
                    detail = f"DENIED_CLEANLY: HTTP {res.status} code={res.error_code}{suffix}"

    return {
        "caseId": case.case_id,
        "group": case.group,
        "target": case.target_id,
        "branch": case.branch,
        "pattern": case.pattern,
        "actor": case.actor,
        "method": case.method,
        "path": case.path,
        "expectAllowed": case.expect_allowed,
        "verdict": verdict,
        "status": res.status,
        "errorCode": res.error_code,
        "mcDimensions": list(case.mc_dimensions),
        "detail": detail,
    }


def _mint_fresh_wechat_closing_payment(fx: AccessFixtures) -> str:
    """即时构造一条刚进入 CLOSING 态的微信待关单支付 ID，避免后台 30s wechat.sweep 提前自动关单造成状态漂移。"""
    client = fx.client
    buyer_tok = fx.token("buyer_a")
    prev = client.command(
        "checkout.preview",
        {"selections": [{"listingId": fx.ids["offer_editable_id"], "quantity": 2, "quotationId": ""}], "delivery": fx.meta["delivery_a"]},
        buyer_tok,
    )
    if prev.status != 200 or not isinstance(prev.data, dict):
        return ""
    order = client.command("order.place", {"checkoutQuoteId": prev.data["id"]}, buyer_tok)
    if order.status != 200 or not isinstance(order.data, dict):
        return ""
    pay = client.command("payment.create", {"orderId": order.data["id"], "channel": "WECHAT"}, buyer_tok)
    if pay.status != 200 or not isinstance(pay.data, dict):
        return ""
    prep = client.request("POST", "/api/wechat/prepay", {"paymentId": pay.data["id"]}, token=buyer_tok)
    if prep.status != 200:
        return ""
    canc = client.command("order.cancel", {"orderId": order.data["id"]}, buyer_tok)
    return str(pay.data["id"]) if canc.status == 200 else ""


def run_suite(
    base_url: str,
    admin_login: str,
    admin_password: str,
    data_root: Path,
    out_path: Path,
    skip_static_check: bool = False,
    timeout: float | None = None,
) -> tuple[int, dict[str, Any]]:
    started_at = datetime.now(timezone.utc).isoformat()
    if not skip_static_check:
        ok_matrix, matrix_errors, matrix_stats = validate_matrix(MATRIX_PATH)
        if not ok_matrix:
            raise RuntimeError("权限矩阵静态校验失败:\n" + "\n".join(matrix_errors))
    else:
        matrix_doc_tmp = yaml.safe_load(MATRIX_PATH.read_text(encoding="utf-8"))
        matrix_stats = {
            "commands": len(matrix_doc_tmp.get("commands", [])),
            "dedicatedWrites": len(matrix_doc_tmp.get("dedicatedWrites", [])),
            "readViews": len(matrix_doc_tmp.get("readViews", [])),
            "dedicatedReads": len(matrix_doc_tmp.get("dedicatedReads", [])),
        }

    matrix = yaml.safe_load(MATRIX_PATH.read_text(encoding="utf-8"))
    client = BlackBoxClient(base_url, timeout=timeout)
    fx = build_fixtures(client, admin_login, admin_password, data_root)

    cases = build_all_cases(matrix, fx)
    records: list[dict[str, Any]] = []
    wx_close_minted: dict[str, str] = {}
    for c in cases:
        if c.group == "dedicated_write" and c.target_id == "WECHAT_CLOSE" and isinstance(c.body, dict):
            sub_key = c.case_id.split(":")[2]
            if sub_key not in wx_close_minted:
                fresh_pid = _mint_fresh_wechat_closing_payment(fx)
                if fresh_pid:
                    wx_close_minted[sub_key] = fresh_pid
            if sub_key in wx_close_minted:
                c.body = {**c.body, "paymentId": wx_close_minted[sub_key]}
        records.append(_run_case(c, fx))
    records.extend(run_special_security_scenarios(fx, matrix))

    gate_failures, gate_summary = evaluate_coverage_gates(matrix, fx, records)
    records.extend(gate_failures)

    verdict_counts = Counter(r["verdict"] for r in records)
    group_counts: dict[str, Counter[str]] = {}
    for r in records:
        group_counts.setdefault(r["group"], Counter())[r["verdict"]] += 1

    pos_200 = sum(1 for r in records if r["expectAllowed"] and r["verdict"] == "PASS" and r["status"] == 200)
    pos_biz = sum(1 for r in records if r["expectAllowed"] and r["verdict"] == "PASS" and r["status"] != 200)
    neg_pass = sum(1 for r in records if not r["expectAllowed"] and r["verdict"] == "PASS")
    mc_enforced = sum(1 for r in records if r["pattern"] == "maker_checker" and r["verdict"] == "PASS")
    esc_enforced = sum(1 for r in records if r["pattern"] == "privilege_escalation" and r["verdict"] == "PASS")

    tested_cmds = {r["target"] for r in records if r["group"] == "command" and r["verdict"] != "SKIPPED_NEEDS_FIXTURE"}
    skipped_cmds = sorted({r["target"] for r in records if r["group"] == "command" and r["verdict"] == "SKIPPED_NEEDS_FIXTURE"})
    tested_views_list = {r["target"] for r in records if r["group"] == "read_list" and r["verdict"] != "SKIPPED_NEEDS_FIXTURE"}
    tested_views_res = {r["target"] for r in records if r["group"] == "read_resource" and r["verdict"] != "SKIPPED_NEEDS_FIXTURE"}

    summary = {
        "totalCases": len(records),
        "verdicts": dict(verdict_counts),
        "positiveHttp200": pos_200,
        "positiveBizRejected": pos_biz,
        "negativeDeniedCleanly": neg_pass,
        "makerCheckerEnforced": mc_enforced,
        "privilegeEscalationEnforced": esc_enforced,
        "commandsCovered": len(tested_cmds),
        "commandsTotal": matrix_stats["commands"],
        "commandsSkipped": skipped_cmds,
        "readViewsListCovered": len(tested_views_list),
        "readViewsResourceCovered": len(tested_views_res),
        "readViewsTotal": matrix_stats["readViews"],
        "byGroup": {k: dict(v) for k, v in group_counts.items()},
        **gate_summary,
    }
    report = {
        "slice": "access-matrix",
        "startedAt": started_at,
        "finishedAt": datetime.now(timezone.utc).isoformat(),
        "baseUrl": base_url,
        "matrixStats": matrix_stats,
        "summary": summary,
        "failures": [r for r in records if r["verdict"] in ("FAIL", "INVALID_TEST_CONSTRUCTION")],
        "skipped": [r for r in records if r["verdict"] == "SKIPPED_NEEDS_FIXTURE"],
        "cases": records,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    s = report["summary"]
    print("=" * 86)
    print("易富路 B2B 权限矩阵黑盒验证摘要（阶段 0 · access-matrix · 矩阵驱动）")
    print("=" * 86)
    print(f"目标服务: {base_url}")
    print(f"矩阵规模: {matrix_stats['commands']} 写命令 | {matrix_stats['dedicatedWrites']} 专用写 | {matrix_stats['readViews']} 读视图 | {matrix_stats['dedicatedReads']} 专用读")
    print(
        f"执行结果: 总用例 {s['totalCases']} | PASS={verdict_counts.get('PASS', 0)} "
        f"(正向200={pos_200}, 正向业务拒={pos_biz}, 越权干净拦截={neg_pass}, 双人复核/自审={mc_enforced} {s['makerCheckerCodes']}, 子集防提权={esc_enforced}) | "
        f"FAIL={verdict_counts.get('FAIL', 0)} | "
        f"INVALID_TEST_CONSTRUCTION={verdict_counts.get('INVALID_TEST_CONSTRUCTION', 0)} | "
        f"SKIPPED_NEEDS_FIXTURE={verdict_counts.get('SKIPPED_NEEDS_FIXTURE', 0)}"
    )
    print(
        f"覆盖统计: 写命令 {s['commandsCovered']}/{s['commandsTotal']} | "
        f"读视图列表 {s['readViewsListCovered']}/{s['readViewsTotal']} | "
        f"读视图单查 {s['readViewsResourceCovered']}/{s['readViewsTotal']} | "
        f"矩阵分支 {s['branchesCovered']}/{s['branchesTotal']} | "
        f"双人复核维度 {s['makerCheckerDimsCovered']}/{s['makerCheckerDimsRequired']} ({s['makerCheckerRulesCovered']}/{s['makerCheckerRulesRequired']} 规则) | "
        f"写非店主隔离 {s['merchantRoleOpsCovered']}/{s['merchantRoleOpsTotal']} | "
        f"写平台分权 {s['writePlatformRoleOpsCovered']}/{s['writePlatformRoleOpsTotal']} | "
        f"读分权隔离 {s['readRoleChecksCovered']}/{s['readRoleChecksTotal']} | "
        f"权限区分度 {s['permissionDistinctionPassed']}/{s['permissionDistinctionTotal']} | "
        f"端点权限区分度 {s['endpointPermDistinctionPassed']}/{s['endpointPermDistinctionTotal']} | "
        f"回执前置AuthMode {s['receiptPreCheckAuthModesCovered']}/{s['receiptAuthModesTotal']} | "
        f"回执已提交复核AuthMode {s['receiptCommittedAuthModesCovered']}/{s['receiptAuthModesTotal']} | "
        f"防提权 {s['privilegeEscalationCovered']}/{s['privilegeEscalationRequired']}"
    )
    if report["failures"]:
        print("-" * 86)
        print(f"发现 {len(report['failures'])} 条失败/无效用例：")
        for f in report["failures"]:
            print(f"  [{f['verdict']}] {f['caseId']} -> {f['detail']}")
    if report["skipped"]:
        print("-" * 86)
        print(f"跳过（需额外夹具）{len(report['skipped'])} 条：")
        for sk in report["skipped"]:
            print(f"  [SKIPPED_NEEDS_FIXTURE] {sk['caseId']} -> {sk['detail']}")
    print(f"机器可读 JSON 报告: {out_path}")
    print("=" * 86)

    return (1 if report["failures"] else 0), report


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="执行基于 spec/access/matrix.yaml 动态生成的黑盒正向与越权 HTTP 测试")
    parser.add_argument("--spawn", action="store_true", help="在专属端口 18082 与专属数据目录启动本地 LocalServer")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"专属端口（默认 {DEFAULT_PORT}）")
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_ROOT, help="专属数据目录（不提交）")
    parser.add_argument("--base-url", default="", help="复用已运行的被测服务地址（例如 http://127.0.0.1:18082）")
    parser.add_argument("--admin-login", default="market_admin", help="平台管理员登录名")
    parser.add_argument("--admin-password", default="", help="平台管理员密码（--base-url 模式下必填）")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="输出机器可读 JSON 报告路径")
    parser.add_argument("--timeout", type=float, default=None, help="单次 HTTP 请求超时秒数（默认 60.0 或 ACCESS_MATRIX_HTTP_TIMEOUT；批处理运维接口至少 90.0）")
    parser.add_argument("--skip-static-check", action="store_true", help="跳过静态源码校验（供黑盒复用或运行时矩阵证伪）")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.spawn:
        server = IsolatedLocalServer(port=args.port, data_root=args.data_dir, clean=True)
        try:
            server.start()
            code, _ = run_suite(server.base_url, server.admin_login, server.admin_password, args.data_dir, args.out, args.skip_static_check, args.timeout)
            return code
        finally:
            server.stop()
    if not args.base_url or not args.admin_password:
        raise SystemExit("未传 --spawn 时，必须同时提供 --base-url 与 --admin-password")
    code, _ = run_suite(args.base_url, args.admin_login, args.admin_password, args.data_dir, args.out, args.skip_static_check, args.timeout)
    return code


if __name__ == "__main__":
    raise SystemExit(main())
