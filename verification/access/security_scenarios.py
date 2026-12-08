#!/usr/bin/env python3
"""跨步骤专项安全不变式测试场景（阶段 0 · access-matrix）。

涵盖：
1. 撤销角色后 guard / receiptGuard 双路径重放旧 Idempotency-Key；
2. 平台与商家看板全量细粒度权限键物理裁剪（DashboardQueryService L272/314/325/361/381 等全部模块）；
3. 全路径读侧脱敏（单查/列表 orders/dispatches、买家与平台 aftersales enrich、payments enrich 剔除 payerOpenId、
   /api/wechat/close 与 payment.closeUnpaid 关单 PII 脱敏、listings _inventory、quotes _lot、suppliers apiKeyHash）；
4. /api/query 全量行级买家/商家/供应商（含不传 supplierId）租户隔离；
5. CommandReceiptQueryService 全部 13 类 AuthMode 已提交回执实时二次复核（含 10 类穿透 preCheck 后 403 拦截）与跨买家 quoteId 隔离；
6. 跨对象混淆代理人二级归属、特权账号保护、平台审核员场景过滤、会话/自定义角色/供应商/API Key 全生命周期吊销及代发对账行级隔离。
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import time
from typing import Any
import uuid

from fixtures import AccessFixtures, PDF_B64
from http_client import BlackBoxClient, HttpResult, find_leaked_markers

_EMPTY = HttpResult("", "", 0, b"", {}, None)


def _rec(
    case_id: str,
    target: str,
    pattern: str,
    actor: str,
    method: str,
    path: str,
    expect_allowed: bool,
    ok: bool,
    status: int | None,
    error_code: str,
    detail: str,
) -> dict[str, Any]:
    return {
        "caseId": case_id,
        "group": "security_scenario",
        "target": target,
        "branch": "",
        "pattern": pattern,
        "actor": actor,
        "method": method,
        "path": path,
        "expectAllowed": expect_allowed,
        "verdict": "PASS" if ok else "FAIL",
        "status": status,
        "errorCode": error_code,
        "mcDimensions": [],
        "detail": detail,
    }


def _register_temp(client: BlackBoxClient, prefix: str) -> tuple[str, str]:
    login = f"{prefix}_{uuid.uuid4().hex[:8]}"
    body = {"login": login, "password": f"P0Sec!{uuid.uuid4().hex[:8]}"}
    resp = client.request("POST", "/api/auth/register", body)
    for _ in range(2):
        if resp.status != 429 or resp.error_code != "RATE_LIMITED":
            break
        time.sleep(max(0.5, 60.2 - (time.time() % 60.0)))
        resp = client.request("POST", "/api/auth/register", body)
    if resp.status != 200 or not isinstance(resp.data, dict):
        return "", ""
    return str(resp.data.get("userId", "")), str(resp.data.get("token", ""))


def _place_order(
    client: BlackBoxClient,
    buyer_token: str,
    listing_id: str,
    qty: int,
    channel: str,
    delivery: dict[str, Any],
    finance_token: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    prev = client.command(
        "checkout.preview",
        {"selections": [{"listingId": listing_id, "quantity": qty, "quotationId": ""}], "delivery": delivery},
        buyer_token,
    )
    if prev.status != 200 or not isinstance(prev.data, dict):
        return {}, {}
    order = client.command("order.place", {"checkoutQuoteId": prev.data["id"]}, buyer_token)
    if order.status != 200 or not isinstance(order.data, dict):
        return {}, {}
    pay = client.command("payment.create", {"orderId": order.data["id"], "channel": channel}, buyer_token)
    if pay.status != 200 or not isinstance(pay.data, dict):
        return order.data, {}
    if finance_token and channel == "TEST":
        conf = client.command(
            "payment.testConfirm",
            {
                "paymentId": pay.data["id"],
                "amountCents": pay.data["amountCents"],
                "payeeRef": pay.data["payeeRef"],
                "providerTradeNo": f"TEST-SEC-{uuid.uuid4().hex[:8]}",
            },
            finance_token,
        )
        if conf.status != 200:
            return {}, {}
    return order.data, pay.data


def _scenario_revoked_role_replay(fx: AccessFixtures) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    client = fx.client
    mx = fx.ids["merchant_x_id"]
    rev_user = fx.principals["revoked_role_user"]
    seller_x = fx.principals["merchant_x_owner"]
    buyer_a = fx.principals["buyer_a"]

    apt_replay_req = client.command(
        "appointment.request",
        {
            "lotId": fx.ids["published_clearance_id"],
            "requestedAt": (datetime.now(timezone.utc) + timedelta(hours=36)).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
            "message": "供 receiptGuard 撤销重放验证",
        },
        buyer_a.token,
    )
    apt_replay_id = apt_replay_req.data.get("id", "") if isinstance(apt_replay_req.data, dict) else ""

    replay_key_guard = f"p0-revoked-guard-{uuid.uuid4().hex}"
    guard_payload = {"merchantId": mx, "thresholdType": "QUANTITY", "minimum": 3, "waiveSkuMinimum": False, "quantityUnit": "件"}
    first_guard = client.command("wholesale.mixed", guard_payload, rev_user.token, idempotency_key=replay_key_guard)
    replay_before_guard = client.command("wholesale.mixed", guard_payload, rev_user.token, idempotency_key=replay_key_guard)

    replay_key_receipt = f"p0-revoked-receipt-{uuid.uuid4().hex}"
    receipt_payload = {"appointmentId": apt_replay_id, "accept": True, "reply": "撤销前确认看货"}
    first_receipt = client.command("appointment.reply", receipt_payload, rev_user.token, idempotency_key=replay_key_receipt)
    replay_before_receipt = client.command("appointment.reply", receipt_payload, rev_user.token, idempotency_key=replay_key_receipt)

    revoke = client.command("merchant.member", {"merchantId": mx, "userId": rev_user.user_id, "roles": []}, seller_x.token)

    replay_after_guard = client.command("wholesale.mixed", guard_payload, rev_user.token, idempotency_key=replay_key_guard)
    receipt_after_guard = client.request("GET", f"/api/command-receipts?command=wholesale.mixed&key={replay_key_guard}", token=rev_user.token)
    replay_after_receipt = client.command("appointment.reply", receipt_payload, rev_user.token, idempotency_key=replay_key_receipt)
    receipt_after_receipt = client.request("GET", f"/api/command-receipts?command=appointment.reply&key={replay_key_receipt}", token=rev_user.token)

    guard_ok = (
        first_guard.status == 200
        and replay_before_guard.status == 200
        and isinstance(first_guard.data, dict)
        and isinstance(replay_before_guard.data, dict)
        and first_guard.data.get("id") == replay_before_guard.data.get("id")
        and revoke.status == 200
        and replay_after_guard.status == 403
        and receipt_after_guard.status == 403
        and not find_leaked_markers(replay_after_guard, fx.victim_markers)
    )
    results.append(
        _rec(
            "SCENARIO:REVOKED_ROLE_IDEMPOTENCY_REPLAY",
            "WHOLESALE_MIXED",
            "revoked_role_replay",
            "revoked_role_user",
            "POST",
            "/api/commands/wholesale.mixed",
            False,
            guard_ok,
            replay_after_guard.status,
            replay_after_guard.error_code,
            f"[guard] 首次={first_guard.status}, 撤销前重放={replay_before_guard.status}, 撤销={revoke.status}, "
            f"撤销后同键重放={replay_after_guard.status}({replay_after_guard.error_code}), "
            f"撤销后查回执={receipt_after_guard.status}({receipt_after_guard.error_code})",
        )
    )

    receipt_ok = (
        apt_replay_req.status == 200
        and bool(apt_replay_id)
        and first_receipt.status == 200
        and replay_before_receipt.status == 200
        and isinstance(first_receipt.data, dict)
        and isinstance(replay_before_receipt.data, dict)
        and first_receipt.data.get("id") == replay_before_receipt.data.get("id")
        and revoke.status == 200
        and replay_after_receipt.status == 403
        and receipt_after_receipt.status == 403
        and not find_leaked_markers(replay_after_receipt, fx.victim_markers)
    )
    results.append(
        _rec(
            "SCENARIO:REVOKED_ROLE_RECEIPT_GUARD_REPLAY",
            "APPOINTMENT_REPLY",
            "revoked_role_replay",
            "revoked_role_user",
            "POST",
            "/api/commands/appointment.reply",
            False,
            receipt_ok,
            replay_after_receipt.status,
            replay_after_receipt.error_code,
            f"[receiptGuard] 预约={apt_replay_req.status}, 首次={first_receipt.status}, 撤销前重放={replay_before_receipt.status}, "
            f"撤销={revoke.status}, 撤销后同键重放={replay_after_receipt.status}({replay_after_receipt.error_code}), "
            f"撤销后查回执={receipt_after_receipt.status}({receipt_after_receipt.error_code})",
        )
    )
    return results


def _scenario_dashboard_trimming(fx: AccessFixtures) -> list[dict[str, Any]]:
    """全量校验平台与商家看板的细粒度权限键物理裁剪（覆盖 DashboardQueryService.java:272/314/325/361/381 等全部模块）。"""
    client = fx.client
    mx = fx.ids["merchant_x_id"]

    plat_actors = [
        "platform_auditor",
        "platform_reviewer",
        "platform_merchant_review_only",
        "platform_clearance_only",
        "platform_wholesale_only",
        "platform_catalog_only",
        "platform_finance",
        "platform_payment_verify_only",
        "platform_recon_only",
        "platform_support",
        "platform_order_read_only",
        "platform_aftersales_decide_only",
        "platform_role_mgr",
    ]
    plat_keys: dict[str, set[str]] = {}
    plat_violations: list[str] = []
    for actor in plat_actors:
        resp = client.request("GET", "/api/dashboard?scope=platform&window=30d", token=fx.token(actor))
        if resp.status != 200 or not isinstance(resp.data, dict):
            plat_violations.append(f"{actor}:HTTP_{resp.status}")
            plat_keys[actor] = set()
        else:
            plat_keys[actor] = set(resp.data.keys())

    # 平台分模块权限键契约：(模块名, 必须出现的有权角色, 键集合)；其余全部平台角色自动归入禁止出现集（全分区零盲区）
    plat_blocks = [
        (
            "finance_gmv",
            ["platform_finance", "platform_recon_only"],
            {"paidOrders", "paidGmvCents", "paidByDay", "netPaidCents", "refundedCents"},
        ),
        (
            "plat_order_metrics_L441",
            ["platform_order_read_only", "platform_support", "platform_finance", "platform_recon_only"],
            {"ordersCreated", "pendingPaymentOrders"},
        ),
        (
            "plat_exception_metrics_L445",
            ["platform_finance", "platform_payment_verify_only", "platform_recon_only"],
            {"closingOrders", "paymentExceptions"},
        ),
        (
            "finance_queues_L272",
            ["platform_finance", "platform_payment_verify_only", "platform_recon_only"],
            {"pendingPayments", "pendingBankVouchers", "pendingInvoices", "pendingRedFlushVerifications", "pendingRefunds"},
        ),
        (
            "reconciliation_L314",
            ["platform_finance", "platform_recon_only"],
            {"reconciliationMismatches"},
        ),
        (
            "merchant_reviews_L325",
            ["platform_reviewer", "platform_merchant_review_only"],
            {"pendingMerchantReviews", "activeMerchants", "suspendedMerchants"},
        ),
        (
            "catalog_reviews_L336",
            ["platform_reviewer", "platform_catalog_only", "platform_clearance_only", "platform_wholesale_only"],
            {"pendingListingReviews", "suspendedListings"},
        ),
        (
            "catalog_clearance_scene",
            ["platform_reviewer", "platform_catalog_only", "platform_clearance_only"],
            {"pendingClearanceReviews", "publishedClearanceListings"},
        ),
        (
            "catalog_wholesale_scene",
            ["platform_reviewer", "platform_catalog_only", "platform_wholesale_only"],
            {"pendingWholesaleReviews", "publishedWholesaleListings"},
        ),
        (
            "aftersales_disputes_L361",
            ["platform_support", "platform_aftersales_decide_only"],
            {"disputedAfterSales"},
        ),
    ]
    for blk, allowed_list, keys in plat_blocks:
        allowed_set = set(allowed_list)
        denied_list = [a for a in plat_actors if a not in allowed_set]
        for a in allowed_list:
            missing = sorted(keys - plat_keys.get(a, set()))
            if missing:
                plat_violations.append(f"{blk}:{a}:missing={missing}")
        for d in denied_list:
            leaked = sorted(keys & plat_keys.get(d, set()))
            if leaked:
                plat_violations.append(f"{blk}:{d}:leaked={leaked}")

    mer_actors = [
        "merchant_x_catalog",
        "merchant_x_fulfillment",
        "merchant_x_aftersales",
        "merchant_x_staff_mgr",
        "merchant_x_staff_only",
        "merchant_x_clearance_create_only",
        "merchant_x_clearance_only",
        "merchant_x_wholesale_create_only",
        "merchant_x_wholesale_edit_only",
        "merchant_x_inv_only",
        "merchant_x_inv_adjust_only",
        "merchant_x_quote_read_only",
        "merchant_x_quote_reply_only",
        "merchant_x_shop_edit_only",
        "merchant_x_order_read_only",
        "merchant_x_ship_only",
        "merchant_x_pickup_verify_only",
        "merchant_x_aftersales_read_only",
        "merchant_x_as_review_only",
        "merchant_x_refund_request_only",
    ]
    mer_keys: dict[str, set[str]] = {}
    mer_violations: list[str] = []
    for actor in mer_actors:
        resp = client.request("GET", f"/api/dashboard?scope=merchant&merchantId={mx}&window=30d", token=fx.token(actor))
        if resp.status != 200 or not isinstance(resp.data, dict):
            mer_violations.append(f"{actor}:HTTP_{resp.status}")
            mer_keys[actor] = set()
        else:
            mer_keys[actor] = set(resp.data.keys())

    # 商家分模块权限键契约：(模块名, 必须出现的有权角色, 键集合)；其余全部商家角色（含 16 项单权）自动归入禁止出现集
    mer_blocks = [
        (
            "mer_finance_gmv_L167",
            ["merchant_x_order_read_only", "merchant_x_fulfillment", "merchant_x_aftersales"],
            {"paidOrders", "paidGmvCents", "paidByDay", "netPaidCents", "refundedCents"},
        ),
        (
            "mer_order_metrics_L441",
            ["merchant_x_order_read_only", "merchant_x_fulfillment", "merchant_x_aftersales"],
            {"ordersCreated", "pendingPaymentOrders", "ordersByState"},
        ),
        (
            "mer_pending_shipments_L453",
            ["merchant_x_order_read_only", "merchant_x_ship_only", "merchant_x_fulfillment", "merchant_x_aftersales"],
            {"pendingShipments"},
        ),
        (
            "mer_catalog_L370",
            [
                "merchant_x_catalog",
                "merchant_x_fulfillment",
                "merchant_x_staff_mgr",
                "merchant_x_inv_only",
                "merchant_x_clearance_create_only",
                "merchant_x_clearance_only",
                "merchant_x_wholesale_create_only",
                "merchant_x_wholesale_edit_only",
            ],
            {"publishedListings", "pendingListings"},
        ),
        (
            "mer_inventory_L381",
            ["merchant_x_catalog", "merchant_x_inv_only", "merchant_x_inv_adjust_only", "merchant_x_fulfillment", "merchant_x_staff_mgr"],
            {"lowStockItems"},
        ),
        (
            "mer_quotes_L391",
            ["merchant_x_catalog", "merchant_x_quote_read_only", "merchant_x_quote_reply_only"],
            {"pendingQuotes", "pendingAppointments"},
        ),
        (
            "mer_aftersales_L404",
            ["merchant_x_aftersales", "merchant_x_aftersales_read_only", "merchant_x_as_review_only", "merchant_x_refund_request_only"],
            {"pendingAfterSales"},
        ),
    ]
    for blk, allowed_list, keys in mer_blocks:
        allowed_set = set(allowed_list)
        denied_list = [a for a in mer_actors if a not in allowed_set]
        for a in allowed_list:
            missing = sorted(keys - mer_keys.get(a, set()))
            if missing:
                mer_violations.append(f"{blk}:{a}:missing={missing}")
        for d in denied_list:
            leaked = sorted(keys & mer_keys.get(d, set()))
            if leaked:
                mer_violations.append(f"{blk}:{d}:leaked={leaked}")

    ok = not plat_violations and not mer_violations
    return [
        _rec(
            "SCENARIO:DASHBOARD_PERMISSION_KEY_TRIMMING",
            "GET_DASHBOARD_PLATFORM,GET_DASHBOARD_MERCHANT",
            "restricted_role",
            "platform_auditor,platform_support,platform_reviewer,platform_finance,platform_payment_verify_only,merchant_x_catalog,merchant_x_ship_only",
            "GET",
            "/api/dashboard?scope=platform|merchant&window=30d",
            True,
            ok,
            200 if ok else 500,
            "" if ok else "DASHBOARD_TRIMMING_VIOLATION",
            f"平台模块({len(plat_blocks)}块/{len(plat_actors)}角色)违规={plat_violations[:10]}, 商家模块({len(mer_blocks)}块/{len(mer_actors)}角色)违规={mer_violations[:10]}",
        )
    ]


def _scenario_list_row_isolation(fx: AccessFixtures, matrix: dict[str, Any]) -> list[dict[str, Any]]:
    client = fx.client
    mx = fx.ids["merchant_x_id"]
    my = fx.ids["merchant_y_id"]
    sup_x = fx.ids["supplier_x_id"]
    sup_b = fx.ids["supplier_b_id"]
    buyer_a_uid = fx.principals["buyer_a"].user_id
    buyer_b_uid = fx.principals["buyer_b"].user_id

    row_leaks: list[str] = []
    empty_victim_views: list[str] = []
    buyer_views = [rv["view"] for rv in matrix.get("readViews", []) if rv.get("buyerListAllowed")]
    merchant_views = [
        rv["view"]
        for rv in matrix.get("readViews", [])
        if rv.get("merchantPermissions") and not rv.get("merchantResourceBlocked")
    ]
    supplier_views = [rv["view"] for rv in matrix.get("readViews", []) if rv.get("supplierScopeAllowed")]

    buyer_checked = 0
    for bv in buyer_views:
        v_resp = client.query(bv, fx.token("buyer_a"), scope="buyer")
        v_items = v_resp.data.get("items", []) if v_resp.status == 200 and isinstance(v_resp.data, dict) else []
        if v_resp.status != 200 or not v_items:
            empty_victim_views.append(f"buyer_a:{bv}(status={v_resp.status},rows={len(v_items)})")
        victim_ids = {str(r.get("id") or "") for r in v_items if r.get("id")}

        resp = client.query(bv, fx.token("buyer_b"), scope="buyer")
        if resp.status != 200 or not isinstance(resp.data, dict):
            row_leaks.append(f"buyer_b:{bv}:HTTP_{resp.status}")
            continue
        items = resp.data.get("items", [])
        buyer_checked += len(items)
        for row in items:
            rid = str(row.get("id") or "")
            if row.get("ownerId") != buyer_b_uid or row.get("ownerId") == buyer_a_uid or (rid and rid in victim_ids):
                row_leaks.append(f"buyer_b:{bv}:owner_leak={rid}/{row.get('ownerId')}")
        mk_leaks = find_leaked_markers(resp, fx.victim_markers)
        if mk_leaks:
            row_leaks.append(f"buyer_b:{bv}:markers={mk_leaks}")

    merchant_checked = 0
    for mv in merchant_views:
        v_resp = client.query(mv, fx.token("merchant_x_owner"), scope="merchant", merchant_id=mx)
        v_items = v_resp.data.get("items", []) if v_resp.status == 200 and isinstance(v_resp.data, dict) else []
        if v_resp.status != 200 or not v_items:
            empty_victim_views.append(f"merchant_x:{mv}(status={v_resp.status},rows={len(v_items)})")
        victim_ids = {str(r.get("id") or "") for r in v_items if r.get("id")}

        resp = client.query(mv, fx.token("merchant_y_owner"), scope="merchant", merchant_id=my)
        if resp.status != 200 or not isinstance(resp.data, dict):
            row_leaks.append(f"merchant_y:{mv}:HTTP_{resp.status}")
            continue
        items = resp.data.get("items", [])
        merchant_checked += len(items)
        for row in items:
            rid = str(row.get("id") or "")
            if mv in ("roles", "roleBindings"):
                if row.get("scopeType") != "MERCHANT" or row.get("scopeId") != my or row.get("scopeId") == mx or (rid and rid in victim_ids):
                    row_leaks.append(f"merchant_y:{mv}:scope_leak={rid}/{row.get('scopeType')}:{row.get('scopeId')}")
            else:
                if row.get("merchantId") != my or row.get("merchantId") == mx or (rid and rid in victim_ids):
                    row_leaks.append(f"merchant_y:{mv}:merchant_leak={rid}/{row.get('merchantId')}")
        mk_leaks = find_leaked_markers(resp, fx.victim_markers)
        if mk_leaks:
            row_leaks.append(f"merchant_y:{mv}:markers={mk_leaks}")

    supplier_checked = 0
    supplier_no_sid_checked = 0
    for sv in supplier_views:
        v_resp = client.query(sv, fx.token("supplier_member"), scope="supplier", supplier_id=sup_x)
        v_items = v_resp.data.get("items", []) if v_resp.status == 200 and isinstance(v_resp.data, dict) else []
        if v_resp.status != 200 or not v_items:
            empty_victim_views.append(f"supplier_x:{sv}(status={v_resp.status},rows={len(v_items)})")
        victim_ids = {str(r.get("id") or "") for r in v_items if r.get("id")}

        resp = client.query(sv, fx.token("supplier_other"), scope="supplier", supplier_id=sup_b)
        if resp.status != 200 or not isinstance(resp.data, dict):
            row_leaks.append(f"supplier_other:{sv}:HTTP_{resp.status}")
            continue
        items = resp.data.get("items", [])
        supplier_checked += len(items)
        for row in items:
            rid = str(row.get("id") or "")
            if row.get("supplierId") != sup_b or row.get("supplierId") == sup_x or (rid and rid in victim_ids):
                row_leaks.append(f"supplier_other:{sv}:supplier_leak={rid}/{row.get('supplierId')}")

        resp_no_sid = client.query(sv, fx.token("supplier_other"), scope="supplier")
        if resp_no_sid.status != 200 or not isinstance(resp_no_sid.data, dict):
            row_leaks.append(f"supplier_other:{sv}(no_supplierId):HTTP_{resp_no_sid.status}")
            continue
        items_no_sid = resp_no_sid.data.get("items", [])
        if not items_no_sid:
            empty_victim_views.append(f"supplier_b:{sv}(no_supplierId,rows=0)")
        supplier_no_sid_checked += len(items_no_sid)
        for row in items_no_sid:
            rid = str(row.get("id") or "")
            if row.get("supplierId") != sup_b or row.get("supplierId") == sup_x or (rid and rid in victim_ids):
                row_leaks.append(f"supplier_other:{sv}(no_supplierId):supplier_leak={rid}/{row.get('supplierId')}")

    row_iso_ok = (
        not row_leaks
        and not empty_victim_views
        and buyer_checked > 0
        and merchant_checked > 0
        and supplier_checked > 0
        and supplier_no_sid_checked > 0
    )
    return [
        _rec(
            "SCENARIO:LIST_ROW_LEVEL_TENANT_ISOLATION",
            "read_list_isolation",
            "row_isolation",
            "buyer_b,merchant_y_owner,supplier_other",
            "GET",
            "/api/query?scope=buyer|merchant|supplier",
            True,
            row_iso_ok,
            200 if row_iso_ok else 500,
            "" if row_iso_ok else ("EMPTY_VICTIM_VIEW" if empty_victim_views and not row_leaks else "ROW_LEVEL_TENANT_LEAK"),
            f"受检视图(buyer={len(buyer_views)}, merchant={len(merchant_views)}, supplier={len(supplier_views)}), "
            f"校验行数(buyer_b={buyer_checked}, merchant_y={merchant_checked}, supplier_b={supplier_checked}, supplier_b_no_sid={supplier_no_sid_checked}), "
            f"空受害者视图={empty_victim_views[:5]}, 泄漏项={row_leaks[:5]}",
        )
    ]


def _scenario_masking_and_disclosure(fx: AccessFixtures) -> list[dict[str, Any]]:
    """全路径读侧脱敏：单查/列表 dispatches & orders、买家与平台 aftersales enrich、payments enrich payerOpenId、关单 PII 脱敏等。"""
    results: list[dict[str, Any]] = []
    client = fx.client
    mx = fx.ids["merchant_x_id"]
    buyer_a = fx.principals["buyer_a"]
    seller_x = fx.principals["merchant_x_owner"]
    fin_tok = fx.token("platform_finance")
    sup_tok = fx.token("platform_support")

    # 1. 列表 dispatches 与 suppliers apiKeyHash 脱敏
    sup_disps = client.query("dispatches", fx.token("supplier_member"), scope="supplier")
    sup_list = client.query("suppliers", seller_x.token, scope="merchant", merchant_id=mx)
    disp_items = sup_disps.data.get("items", []) if isinstance(sup_disps.data, dict) else []
    sup_items = sup_list.data.get("items", []) if isinstance(sup_list.data, dict) else []
    cost_hidden = all(line.get("supplierCostCents") is None for d in disp_items for line in d.get("lines", []))
    hash_hidden = all("apiKeyHash" not in row for row in sup_items)
    mask_ok = sup_disps.status == 200 and sup_list.status == 200 and len(disp_items) > 0 and cost_hidden and hash_hidden
    results.append(
        _rec(
            "SCENARIO:SUPPLIER_COST_AND_APIKEY_MASKING",
            "dispatches,suppliers",
            "masking",
            "supplier_member",
            "GET",
            "/api/query?view=dispatches&scope=supplier",
            True,
            mask_ok,
            sup_disps.status,
            sup_disps.error_code,
            f"dispatches数={len(disp_items)}, 内部成本已隐藏={cost_hidden}, apiKeyHash已隐藏={hash_hidden}",
        )
    )

    # 2. 单查 orders 脱敏 + 单查 dispatches 脱敏（ResourceMaskingPolicy.java:83-99）
    ord_drop_id = fx.ids["ord_drop_a_id"]
    ord_drop_buyer = client.request("GET", f"/api/resources/orders/{ord_drop_id}", token=buyer_a.token)
    ord_drop_mer = client.request("GET", f"/api/resources/orders/{ord_drop_id}", token=seller_x.token)
    ord_drop_fin = client.request("GET", f"/api/resources/orders/{ord_drop_id}", token=fin_tok)
    buyer_cost_hidden = (
        ord_drop_buyer.status == 200
        and isinstance(ord_drop_buyer.data, dict)
        and bool(ord_drop_buyer.data.get("lines"))
        and all(ln.get("supplierCostCents") is None for ln in ord_drop_buyer.data.get("lines", []))
    )
    mer_cost_visible = (
        ord_drop_mer.status == 200
        and isinstance(ord_drop_mer.data, dict)
        and any(ln.get("supplierCostCents") == 900 for ln in ord_drop_mer.data.get("lines", []))
    )
    fin_drop_del = ord_drop_fin.data.get("delivery", {}) if ord_drop_fin.status == 200 and isinstance(ord_drop_fin.data, dict) else {}
    ord_plat_fin = client.request("GET", f"/api/resources/orders/{fx.ids['buyer_a_order_paid_id']}", token=fin_tok)
    fin_del = ord_plat_fin.data.get("delivery", {}) if isinstance(ord_plat_fin.data, dict) else {}
    plat_pii_masked = (
        ord_plat_fin.status == 200
        and fin_del.get("receiver") == "***"
        and fin_del.get("address") == "***"
        and fin_del.get("phone") != "13857108801"
        and ord_drop_fin.status == 200
        and isinstance(ord_drop_fin.data, dict)
        and any(ln.get("supplierCostCents") == 900 for ln in ord_drop_fin.data.get("lines", []))
        and fin_drop_del.get("receiver") == "***"
        and fin_drop_del.get("address") == "***"
        and fin_drop_del.get("phone") != "13857108801"
    )
    # 2a. 平台订单/售后运营单查代发订单：禁止暴露 supplierCostCents（锁死 ResourceMaskingPolicy.canSeeSupplierCost）
    plat_ops_order_checks: list[bool] = []
    for ops_actor in ("platform_support", "platform_order_read_only", "platform_aftersales_decide_only"):
        r_ops = client.request("GET", f"/api/resources/orders/{ord_drop_id}", token=fx.token(ops_actor))
        r_lines = r_ops.data.get("lines", []) if r_ops.status == 200 and isinstance(r_ops.data, dict) else []
        r_del = r_ops.data.get("delivery", {}) if r_ops.status == 200 and isinstance(r_ops.data, dict) else {}
        r_phone = str(r_del.get("phone") or "")
        plat_ops_order_checks.append(
            r_ops.status == 200
            and len(r_lines) > 0
            and all(ln.get("supplierCostCents") is None for ln in r_lines)
            and r_phone != "13857108801"
            and "****" in r_phone
        )
    plat_ops_order_cost_masked = all(plat_ops_order_checks)

    # 2b. 单查 GET /api/resources/dispatches/{id} 成本脱敏（supplier_member & platform_support 必须隐藏，merchant_x_owner & platform_finance 可见 900）
    disp_target_id = fx.ids["dispatch_a_waybill_id"]
    res_disp_sup = client.request("GET", f"/api/resources/dispatches/{disp_target_id}", token=fx.token("supplier_member"))
    res_disp_psup = client.request("GET", f"/api/resources/dispatches/{disp_target_id}", token=sup_tok)
    res_disp_mer = client.request("GET", f"/api/resources/dispatches/{disp_target_id}", token=seller_x.token)
    res_disp_fin = client.request("GET", f"/api/resources/dispatches/{disp_target_id}", token=fin_tok)
    res_disp_cost_masked = (
        res_disp_sup.status == 200
        and isinstance(res_disp_sup.data, dict)
        and bool(res_disp_sup.data.get("lines"))
        and all(ln.get("supplierCostCents") is None for ln in res_disp_sup.data.get("lines", []))
        and res_disp_psup.status == 200
        and isinstance(res_disp_psup.data, dict)
        and bool(res_disp_psup.data.get("lines"))
        and all(ln.get("supplierCostCents") is None for ln in res_disp_psup.data.get("lines", []))
        and res_disp_mer.status == 200
        and isinstance(res_disp_mer.data, dict)
        and any(ln.get("supplierCostCents") == 900 for ln in res_disp_mer.data.get("lines", []))
        and res_disp_fin.status == 200
        and isinstance(res_disp_fin.data, dict)
        and any(ln.get("supplierCostCents") == 900 for ln in res_disp_fin.data.get("lines", []))
    )

    # 3. 列表脱敏 listRowMasker（orders & dispatches）
    list_ord_fin = client.query("orders", fin_tok, scope="platform")
    list_ord_fin_items = list_ord_fin.data.get("items", []) if list_ord_fin.status == 200 and isinstance(list_ord_fin.data, dict) else []
    list_ord_fin_pii_masked = (
        list_ord_fin.status == 200
        and len(list_ord_fin_items) > 0
        and all(
            isinstance(r.get("delivery"), dict)
            and r["delivery"].get("receiver") == "***"
            and r["delivery"].get("address") == "***"
            and r["delivery"].get("phone") != "13857108801"
            for r in list_ord_fin_items
        )
        and any(
            r.get("id") == ord_drop_id and any(ln.get("supplierCostCents") == 900 for ln in r.get("lines", []))
            for r in list_ord_fin_items
        )
    )
    list_ord_sup = client.query("orders", sup_tok, scope="platform")
    list_ord_sup_items = list_ord_sup.data.get("items", []) if list_ord_sup.status == 200 and isinstance(list_ord_sup.data, dict) else []
    list_ord_sup_cost_masked = (
        list_ord_sup.status == 200
        and any(r.get("id") == ord_drop_id for r in list_ord_sup_items)
        and all(ln.get("supplierCostCents") is None for r in list_ord_sup_items for ln in r.get("lines", []))
    )
    list_ord_buyer = client.query("orders", buyer_a.token, scope="buyer")
    list_ord_buyer_items = list_ord_buyer.data.get("items", []) if list_ord_buyer.status == 200 and isinstance(list_ord_buyer.data, dict) else []
    list_ord_buyer_cost_masked = (
        list_ord_buyer.status == 200
        and any(r.get("id") == ord_drop_id for r in list_ord_buyer_items)
        and all(ln.get("supplierCostCents") is None for r in list_ord_buyer_items for ln in r.get("lines", []))
    )
    list_disp_sup = client.query("dispatches", sup_tok, scope="platform")
    list_disp_sup_items = list_disp_sup.data.get("items", []) if list_disp_sup.status == 200 and isinstance(list_disp_sup.data, dict) else []
    list_disp_fin = client.query("dispatches", fin_tok, scope="platform")
    list_disp_fin_items = list_disp_fin.data.get("items", []) if list_disp_fin.status == 200 and isinstance(list_disp_fin.data, dict) else []
    list_disp_plat_cost_masked = (
        list_disp_sup.status == 200
        and len(list_disp_sup_items) > 0
        and all(ln.get("supplierCostCents") is None for r in list_disp_sup_items for ln in r.get("lines", []))
        and list_disp_fin.status == 200
        and any(ln.get("supplierCostCents") == 900 for r in list_disp_fin_items for ln in r.get("lines", []))
    )

    # 4. enrich=true 富化裁剪：listings _inventory（含商家最小库存权限隔离）、quotes _lot、买家/商家/平台 aftersales _order、payments 剔除 payerOpenId
    enr_list_rev = client.query("listings", fx.token("platform_reviewer"), scope="platform", enrich=True)
    enr_list_rev_items = enr_list_rev.data.get("items", []) if enr_list_rev.status == 200 and isinstance(enr_list_rev.data, dict) else []
    enr_list_mer = client.query("listings", seller_x.token, scope="merchant", merchant_id=mx, enrich=True)
    enr_list_mer_items = enr_list_mer.data.get("items", []) if enr_list_mer.status == 200 and isinstance(enr_list_mer.data, dict) else []
    enr_list_inv_read = client.query("listings", fx.token("merchant_x_inv_only"), scope="merchant", merchant_id=mx, enrich=True)
    enr_list_inv_read_items = enr_list_inv_read.data.get("items", []) if enr_list_inv_read.status == 200 and isinstance(enr_list_inv_read.data, dict) else []
    # 验证 MERCHANT_INVENTORY_ADJUST 亦可读取 _inventory（搭配清仓编辑以通过 listings 列表读权）
    inv_adj_u, inv_adj_tok = _register_temp(client, "p0_enr_invadj")
    inv_adj_role = client.command(
        "role.create",
        {"scopeType": "MERCHANT", "scopeId": mx, "code": f"P0_ENRIADJ_{uuid.uuid4().hex[:6].upper()}", "name": "富化库存调整对照", "permissions": ["merchant.clearance.edit", "merchant.inventory.adjust"]},
        seller_x.token,
    )
    inv_adj_rid = inv_adj_role.data.get("id", "") if inv_adj_role.status == 200 and isinstance(inv_adj_role.data, dict) else ""
    inv_adj_bind = client.command("role.binding", {"userId": inv_adj_u, "scopeType": "MERCHANT", "scopeId": mx, "roleId": inv_adj_rid, "enabled": True}, seller_x.token) if inv_adj_rid and inv_adj_u else _EMPTY
    enr_list_inv_adj = client.query("listings", inv_adj_tok, scope="merchant", merchant_id=mx, enrich=True) if inv_adj_bind.status == 200 else _EMPTY
    enr_list_inv_adj_items = enr_list_inv_adj.data.get("items", []) if enr_list_inv_adj.status == 200 and isinstance(enr_list_inv_adj.data, dict) else []
    # 无库存权限的商家商品编辑/创建成员必须 _inventory is None（锁死 ResourceListEnricher.java:128-132）
    non_inv_mer_ok: list[bool] = []
    for no_inv_actor in (
        "merchant_x_clearance_only",
        "merchant_x_wholesale_edit_only",
        "merchant_x_clearance_create_only",
        "merchant_x_wholesale_create_only",
    ):
        r_no_inv = client.query("listings", fx.token(no_inv_actor), scope="merchant", merchant_id=mx, enrich=True)
        r_no_inv_items = r_no_inv.data.get("items", []) if r_no_inv.status == 200 and isinstance(r_no_inv.data, dict) else []
        non_inv_mer_ok.append(
            r_no_inv.status == 200
            and len(r_no_inv_items) > 0
            and all(r.get("_inventory") is None for r in r_no_inv_items)
        )
    enrich_inv_masked = (
        enr_list_rev.status == 200
        and len(enr_list_rev_items) > 0
        and all(r.get("_inventory") is None for r in enr_list_rev_items)
        and enr_list_mer.status == 200
        and any(isinstance(r.get("_inventory"), dict) for r in enr_list_mer_items)
        and enr_list_inv_read.status == 200
        and any(isinstance(r.get("_inventory"), dict) for r in enr_list_inv_read_items)
        and enr_list_inv_adj.status == 200
        and any(isinstance(r.get("_inventory"), dict) for r in enr_list_inv_adj_items)
        and all(non_inv_mer_ok)
    )
    enr_quotes_buyer = client.query("quotes", buyer_a.token, scope="buyer", enrich=True)
    enr_quotes_items = enr_quotes_buyer.data.get("items", []) if enr_quotes_buyer.status == 200 and isinstance(enr_quotes_buyer.data, dict) else []
    enrich_quotes_lot_masked = (
        enr_quotes_buyer.status == 200
        and len(enr_quotes_items) > 0
        and all(
            isinstance(r.get("_lot"), dict)
            and "supplierCostCents" not in r["_lot"]
            and "supplierId" not in r["_lot"]
            and "supplierSkuCode" not in r["_lot"]
            for r in enr_quotes_items
        )
    )

    # 4b. 买家与无订单读权商家售后人员 aftersales enrich _order 脱敏（ResourceListEnricher.java:355-361 & ResourceMaskingPolicy.java:101-109）
    as_drop_open = client.command(
        "aftersales.open",
        {
            "orderId": ord_drop_id,
            "type": "REFUND_ONLY",
            "quantities": {fx.ids["dispatch_a_waybill_line_id"]: 1},
            "includeFreight": False,
            "reason": "阶段0代发订单买家售后富化成本脱敏验证",
            "evidenceIds": [fx.ids["buyer_a_as_ev"]],
        },
        buyer_a.token,
    )
    enr_as_buyer = client.query("aftersales", buyer_a.token, scope="buyer", enrich=True)
    enr_as_buyer_items = enr_as_buyer.data.get("items", []) if enr_as_buyer.status == 200 and isinstance(enr_as_buyer.data, dict) else []
    enr_as_buyer_drop = [r for r in enr_as_buyer_items if r.get("orderId") == ord_drop_id]
    enr_as_mer = client.query("aftersales", seller_x.token, scope="merchant", merchant_id=mx, enrich=True)
    enr_as_mer_items = enr_as_mer.data.get("items", []) if enr_as_mer.status == 200 and isinstance(enr_as_mer.data, dict) else []
    enr_as_mer_drop = [r for r in enr_as_mer_items if r.get("orderId") == ord_drop_id]
    # 正向非店主订单读权对照：merchant_x_aftersales（预置 AFTERSALES 含 MERCHANT_ORDER_READ）可见原始成本与明文手机号
    enr_as_mer_preset = client.query("aftersales", fx.token("merchant_x_aftersales"), scope="merchant", merchant_id=mx, enrich=True)
    enr_as_mer_preset_items = enr_as_mer_preset.data.get("items", []) if enr_as_mer_preset.status == 200 and isinstance(enr_as_mer_preset.data, dict) else []
    enr_as_mer_preset_drop = [r for r in enr_as_mer_preset_items if r.get("orderId") == ord_drop_id]
    # 负向无订单读权商家售后单权角色：必须隐藏 supplierCostCents 且脱敏买家手机号
    mer_as_no_order_checks: list[bool] = []
    for as_only_actor in ("merchant_x_aftersales_read_only", "merchant_x_as_review_only", "merchant_x_refund_request_only"):
        r_as_m = client.query("aftersales", fx.token(as_only_actor), scope="merchant", merchant_id=mx, enrich=True)
        r_as_items = r_as_m.data.get("items", []) if r_as_m.status == 200 and isinstance(r_as_m.data, dict) else []
        r_as_drop = [r for r in r_as_items if r.get("orderId") == ord_drop_id]
        mer_as_no_order_checks.append(
            r_as_m.status == 200
            and len(r_as_drop) > 0
            and all(
                isinstance(r.get("_order"), dict)
                and bool(r["_order"].get("lines"))
                and all(ln.get("supplierCostCents") is None for ln in r["_order"].get("lines", []))
                and isinstance(r["_order"].get("delivery"), dict)
                and r["_order"]["delivery"].get("phone") != "13857108801"
                and "****" in str(r["_order"]["delivery"].get("phone") or "")
                for r in r_as_drop
            )
        )
    enrich_as_mer_no_order_masked = (
        enr_as_mer_preset.status == 200
        and len(enr_as_mer_preset_drop) > 0
        and any(
            isinstance(r.get("_order"), dict)
            and any(ln.get("supplierCostCents") == 900 for ln in r["_order"].get("lines", []))
            and isinstance(r["_order"].get("delivery"), dict)
            and r["_order"]["delivery"].get("phone") == "13857108801"
            for r in enr_as_mer_preset_drop
        )
        and all(mer_as_no_order_checks)
    )
    enrich_as_buyer_cost_masked = (
        as_drop_open.status == 200
        and enr_as_buyer.status == 200
        and len(enr_as_buyer_drop) > 0
        and all(
            isinstance(r.get("_order"), dict)
            and bool(r["_order"].get("lines"))
            and all(ln.get("supplierCostCents") is None for ln in r["_order"].get("lines", []))
            for r in enr_as_buyer_drop
        )
        and enr_as_mer.status == 200
        and len(enr_as_mer_drop) > 0
        and any(
            isinstance(r.get("_order"), dict)
            and any(ln.get("supplierCostCents") == 900 for ln in r["_order"].get("lines", []))
            for r in enr_as_mer_drop
        )
    )

    enr_as_sup = client.query("aftersales", sup_tok, scope="platform", enrich=True)
    enr_as_items = enr_as_sup.data.get("items", []) if enr_as_sup.status == 200 and isinstance(enr_as_sup.data, dict) else []
    enrich_as_order_masked = (
        enr_as_sup.status == 200
        and len(enr_as_items) > 0
        and any(isinstance(r.get("_order"), dict) for r in enr_as_items)
        and all(
            (not isinstance(r.get("_order"), dict))
            or (
                all(ln.get("supplierCostCents") is None for ln in r["_order"].get("lines", []))
                and (not isinstance(r["_order"].get("delivery"), dict) or r["_order"]["delivery"].get("phone") != "13857108801")
            )
            for r in enr_as_items
        )
    )

    # 4c. 支付列表富化剔除微信 payerOpenId（ResourceListEnricher.java:199-200）
    enr_pay_fin = client.query("payments", fin_tok, scope="platform", enrich=True)
    enr_pay_items = enr_pay_fin.data.get("items", []) if enr_pay_fin.status == 200 and isinstance(enr_pay_fin.data, dict) else []
    wx_pay_rows = [r for r in enr_pay_items if r.get("channel") == "WECHAT"]
    enrich_pay_openid_masked = (
        enr_pay_fin.status == 200
        and len(wx_pay_rows) > 0
        and all("payerOpenId" not in r for r in enr_pay_items)
    )

    # 5. 关单响应买家 PII 与代发供应商成本/标识脱敏（ClosedOrderDisclosure.PAYMENT_VERIFIER vs RECONCILIATION_READER + ResourceMaskingPolicy.maskSupplierReference）
    pv_tok = fx.token("platform_payment_verify_only")
    drop_offer_id = fx.ids["offer_drop_a_id"]

    # 5a. 非对账支付核验员（platform_payment_verify_only）单查与列表查代发订单 -> 必命中 maskSupplierReference（supplierId="***", supplierSkuCode="", supplierCostCents=None）
    res_ord_pv = client.request("GET", f"/api/resources/orders/{ord_drop_id}", token=pv_tok)
    res_ord_pv_lines = res_ord_pv.data.get("lines", []) if res_ord_pv.status == 200 and isinstance(res_ord_pv.data, dict) else []
    res_ord_pv_del = res_ord_pv.data.get("delivery", {}) if res_ord_pv.status == 200 and isinstance(res_ord_pv.data, dict) else {}
    list_ord_pv = client.query("orders", pv_tok, scope="platform")
    list_ord_pv_items = list_ord_pv.data.get("items", []) if list_ord_pv.status == 200 and isinstance(list_ord_pv.data, dict) else []
    list_ord_pv_drop = next((r for r in list_ord_pv_items if r.get("id") == ord_drop_id), {})
    list_ord_pv_lines = list_ord_pv_drop.get("lines", []) if isinstance(list_ord_pv_drop, dict) else []
    pv_supplier_ref_masked = (
        res_ord_pv.status == 200
        and len(res_ord_pv_lines) > 0
        and res_ord_pv_del.get("receiver") == "***"
        and res_ord_pv_del.get("address") == "***"
        and all(
            ln.get("supplierId") == "***" and ln.get("supplierSkuCode") == "" and ln.get("supplierCostCents") is None
            for ln in res_ord_pv_lines
        )
        and list_ord_pv.status == 200
        and len(list_ord_pv_lines) > 0
        and all(
            ln.get("supplierId") == "***" and ln.get("supplierSkuCode") == "" and ln.get("supplierCostCents") is None
            for ln in list_ord_pv_lines
        )
    )

    # 5b. 代发商品关单：platform_payment_verify_only（PAYMENT_VERIFIER）关 WECHAT & BANK 单须脱敏 PII 且不含 supplierCostCents；platform_finance（RECONCILIATION_READER）关 BANK 单可见 900
    wx_ord_c, wx_pay_c = _place_order(client, buyer_a.token, drop_offer_id, 1, "WECHAT", fx.meta["delivery_a"])
    wx_prep_c = client.request("POST", "/api/wechat/prepay", {"paymentId": wx_pay_c.get("id", "")}, token=buyer_a.token) if wx_pay_c else _EMPTY
    wx_cancel_c = client.command("order.cancel", {"orderId": wx_ord_c.get("id", "")}, buyer_a.token) if wx_prep_c.status == 200 else _EMPTY
    wx_close_resp = client.request("POST", "/api/wechat/close", {"paymentId": wx_pay_c.get("id", "")}, token=pv_tok) if wx_cancel_c.status == 200 else _EMPTY
    wx_close_del = wx_close_resp.data.get("delivery", {}) if wx_close_resp.status == 200 and isinstance(wx_close_resp.data, dict) else {}
    wx_close_lines = wx_close_resp.data.get("lines", []) if wx_close_resp.status == 200 and isinstance(wx_close_resp.data, dict) else []

    bk_ord_c, bk_pay_c = _place_order(client, buyer_a.token, drop_offer_id, 1, "BANK", fx.meta["delivery_a"])
    bk_cancel_c = client.command("order.cancel", {"orderId": bk_ord_c.get("id", "")}, buyer_a.token) if bk_ord_c and bk_pay_c else _EMPTY
    bk_close_resp = (
        client.command(
            "payment.closeUnpaid",
            {"orderId": bk_ord_c["id"], "paymentId": bk_pay_c["id"], "bankCheckReference": "P0-CLOSE-MASK-PV-CHK"},
            pv_tok,
        )
        if bk_cancel_c.status == 200
        else _EMPTY
    )
    bk_close_del = bk_close_resp.data.get("delivery", {}) if bk_close_resp.status == 200 and isinstance(bk_close_resp.data, dict) else {}
    bk_close_lines = bk_close_resp.data.get("lines", []) if bk_close_resp.status == 200 and isinstance(bk_close_resp.data, dict) else []

    bk_ord_fin, bk_pay_fin = _place_order(client, buyer_a.token, drop_offer_id, 1, "BANK", fx.meta["delivery_a"])
    bk_cancel_fin = client.command("order.cancel", {"orderId": bk_ord_fin.get("id", "")}, buyer_a.token) if bk_ord_fin and bk_pay_fin else _EMPTY
    bk_close_fin_resp = (
        client.command(
            "payment.closeUnpaid",
            {"orderId": bk_ord_fin["id"], "paymentId": bk_pay_fin["id"], "bankCheckReference": "P0-CLOSE-MASK-FIN-CHK"},
            fin_tok,
        )
        if bk_cancel_fin.status == 200
        else _EMPTY
    )
    bk_close_fin_del = bk_close_fin_resp.data.get("delivery", {}) if bk_close_fin_resp.status == 200 and isinstance(bk_close_fin_resp.data, dict) else {}
    bk_close_fin_lines = bk_close_fin_resp.data.get("lines", []) if bk_close_fin_resp.status == 200 and isinstance(bk_close_fin_resp.data, dict) else []

    def _is_closed_delivery_masked(d: dict[str, Any], resp: HttpResult) -> bool:
        phone = str(d.get("phone") or "")
        return (
            resp.status == 200
            and d.get("receiver") == ""
            and d.get("address") == ""
            and phone != "13857108801"
            and "****" in phone
            and not find_leaked_markers(resp, fx.victim_markers)
        )

    closed_order_pii_masked = (
        wx_cancel_c.status == 200
        and bk_cancel_c.status == 200
        and bk_cancel_fin.status == 200
        and _is_closed_delivery_masked(wx_close_del, wx_close_resp)
        and _is_closed_delivery_masked(bk_close_del, bk_close_resp)
        and _is_closed_delivery_masked(bk_close_fin_del, bk_close_fin_resp)
        and len(wx_close_lines) > 0
        and all("supplierCostCents" not in ln and ln.get("supplierCostCents") is None for ln in wx_close_lines)
        and len(bk_close_lines) > 0
        and all("supplierCostCents" not in ln and ln.get("supplierCostCents") is None for ln in bk_close_lines)
        and any(ln.get("supplierCostCents") == 900 for ln in bk_close_fin_lines)
    )

    masking_all_ok = (
        buyer_cost_hidden
        and mer_cost_visible
        and plat_pii_masked
        and plat_ops_order_cost_masked
        and res_disp_cost_masked
        and list_ord_fin_pii_masked
        and list_ord_sup_cost_masked
        and list_ord_buyer_cost_masked
        and list_disp_plat_cost_masked
        and enrich_inv_masked
        and enrich_quotes_lot_masked
        and enrich_as_buyer_cost_masked
        and enrich_as_mer_no_order_masked
        and enrich_as_order_masked
        and enrich_pay_openid_masked
        and pv_supplier_ref_masked
        and closed_order_pii_masked
    )
    results.append(
        _rec(
            "SCENARIO:ORDERS_AND_DASHBOARD_MASKING",
            "orders,dispatches,listings,quotes,aftersales,payments,WECHAT_CLOSE,PAYMENT_CLOSE_UNPAID",
            "masking",
            "buyer_a,supplier_member,platform_finance,platform_payment_verify_only,platform_support,platform_order_read_only,platform_aftersales_decide_only,platform_reviewer,merchant_x_inv_only,merchant_x_clearance_only,merchant_x_aftersales_read_only",
            "GET",
            "/api/resources/{orders,dispatches}/{id},/api/query?enrich=true,/api/wechat/close",
            True,
            masking_all_ok,
            200 if masking_all_ok else 500,
            "" if masking_all_ok else "MASKING_OR_DISCLOSURE_VIOLATION",
            f"单查(买家orders成本={buyer_cost_hidden},商家orders成本={mer_cost_visible},财务PII={plat_pii_masked},平台运营orders成本={plat_ops_order_cost_masked},单查dispatches成本={res_disp_cost_masked},核验员代发脱敏={pv_supplier_ref_masked}), "
            f"列表脱敏(财务ordersPII={list_ord_fin_pii_masked},客服orders成本={list_ord_sup_cost_masked},买家orders成本={list_ord_buyer_cost_masked},客服dispatches成本={list_disp_plat_cost_masked}), "
            f"enrich(listings库存最小权={enrich_inv_masked},quotes批次={enrich_quotes_lot_masked},买家aftersales成本={enrich_as_buyer_cost_masked},无订单权商家aftersales={enrich_as_mer_no_order_masked},平台aftersales={enrich_as_order_masked},payments去payerOpenId={enrich_pay_openid_masked}), "
            f"关单PII与非对账代发成本脱敏(wx/bank/fin={closed_order_pii_masked})",
        )
    )
    return results


def _scenario_receipt_committed_authority_all_modes(fx: AccessFixtures) -> list[dict[str, Any]]:
    """覆盖 CommandReceiptQueryService.verifyCommittedAuthority 全部 13 类 AuthMode 与跨买家 quoteId 隔离。"""
    results: list[dict[str, Any]] = []
    client = fx.client
    mx = fx.ids["merchant_x_id"]
    my = fx.ids["merchant_y_id"]
    sup_x = fx.ids["supplier_x_id"]
    buyer_a = fx.principals["buyer_a"]
    buyer_b_tok = fx.token("buyer_b")
    seller_x = fx.principals["merchant_x_owner"]
    seller_y = fx.principals["merchant_y_owner"]
    admin_tok = fx.token("platform_admin")
    fin_tok = fx.token("platform_finance")

    def _query_rc(cmd: str, key: str, tok: str) -> HttpResult:
        return client.request("GET", f"/api/command-receipts?command={cmd}&key={key}", token=tok)

    def _is_rc_status(resp: HttpResult, expected: str) -> bool:
        return resp.status == 200 and isinstance(resp.data, dict) and resp.data.get("status") == expected

    # 1. MERCHANT_ANY（多商家撤销商家 X 保留商家 Y -> 穿透 preCheck，verifyCommittedAuthority 拦截 403）
    mm_user = fx.principals["multi_merchant_revokable"]
    mm_key = f"p0-mm-receipt-{uuid.uuid4().hex}"
    mm_exec = client.command("wholesale.mixed", {"merchantId": mx, "thresholdType": "QUANTITY", "minimum": 4, "waiveSkuMinimum": False, "quantityUnit": "件"}, mm_user.token, idempotency_key=mm_key)
    mm_before = _query_rc("wholesale.mixed", mm_key, mm_user.token)
    mm_revoke = client.command("merchant.member", {"merchantId": mx, "userId": mm_user.user_id, "roles": []}, seller_x.token)
    mm_precheck = _query_rc("wholesale.mixed", f"nonexistent-{uuid.uuid4().hex}", mm_user.token)
    mm_after = _query_rc("wholesale.mixed", mm_key, mm_user.token)
    mm_ok = mm_exec.status == 200 and _is_rc_status(mm_before, "COMMITTED") and mm_revoke.status == 200 and _is_rc_status(mm_precheck, "NOT_FOUND") and mm_after.status == 403 and not find_leaked_markers(mm_after, fx.victim_markers)
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_AUTHORITY_MULTI_MERCHANT_REVOKE", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "multi_merchant_revokable", "GET", "/api/command-receipts?command=wholesale.mixed", False, mm_ok, mm_after.status, mm_after.error_code, f"MERCHANT_ANY: exec={mm_exec.status}, before={mm_before.status}, revoke={mm_revoke.status}, preCheck={mm_precheck.status}, after={mm_after.status}({mm_after.error_code})"))

    # 2. EVIDENCE（撤销平台角色后阻断回执 + 直读 /api/evidence/{id} 404 + WAREHOUSE_RECEIPT/INVOICE 单权精准降权区分）
    ev_rev = fx.principals["platform_ev_revokable"]
    k_inv, k_wh = f"p0-ev-inv-{uuid.uuid4().hex}", f"p0-ev-wh-{uuid.uuid4().hex}"
    up_inv = client.command("evidence.upload", {"mediaType": "application/pdf", "base64": PDF_B64, "purpose": "INVOICE"}, ev_rev.token, idempotency_key=k_inv)
    up_wh = client.command("evidence.upload", {"mediaType": "application/pdf", "base64": PDF_B64, "purpose": "WAREHOUSE_RECEIPT"}, ev_rev.token, idempotency_key=k_wh)
    inv_ev_id = up_inv.data.get("id", "") if up_inv.status == 200 and isinstance(up_inv.data, dict) else ""
    wh_ev_id = up_wh.data.get("id", "") if up_wh.status == 200 and isinstance(up_wh.data, dict) else ""
    rc_inv_b, rc_wh_b = _query_rc("evidence.upload", k_inv, ev_rev.token), _query_rc("evidence.upload", k_wh, ev_rev.token)
    ev_dl_inv_b = client.request("GET", f"/api/evidence/{inv_ev_id}", token=ev_rev.token) if inv_ev_id else _EMPTY
    ev_dl_wh_b = client.request("GET", f"/api/evidence/{wh_ev_id}", token=ev_rev.token) if wh_ev_id else _EMPTY
    ev_revoke = client.command("platform.roles", {"userId": ev_rev.user_id, "roles": []}, admin_tok)
    rc_ev_pre = _query_rc("evidence.upload", f"nonexistent-{uuid.uuid4().hex}", ev_rev.token)
    rc_inv_a, rc_wh_a = _query_rc("evidence.upload", k_inv, ev_rev.token), _query_rc("evidence.upload", k_wh, ev_rev.token)
    ev_dl_inv_a = client.request("GET", f"/api/evidence/{inv_ev_id}", token=ev_rev.token) if inv_ev_id else _EMPTY
    ev_dl_wh_a = client.request("GET", f"/api/evidence/{wh_ev_id}", token=ev_rev.token) if wh_ev_id else _EMPTY

    # 2b. 单权精准降权区分 WAREHOUSE_RECEIPT (PLATFORM_AFTERSALES_DECIDE) vs INVOICE (PLATFORM_PAYMENT_VERIFY | PLATFORM_RECONCILIATION_READ)
    r_ev_asd = client.command("role.create", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_EVASD_{uuid.uuid4().hex[:6].upper()}", "name": "临时证据售后仲裁", "permissions": ["platform.aftersales.decide"]}, admin_tok)
    r_ev_pv = client.command("role.create", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_EVPV_{uuid.uuid4().hex[:6].upper()}", "name": "临时证据支付核验", "permissions": ["platform.payment.verify"]}, admin_tok)
    r_ev_rec = client.command("role.create", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_EVREC_{uuid.uuid4().hex[:6].upper()}", "name": "临时证据对账只读", "permissions": ["platform.reconciliation.read"]}, admin_tok)
    r_ev_asd_id = r_ev_asd.data.get("id", "") if r_ev_asd.status == 200 and isinstance(r_ev_asd.data, dict) else ""
    r_ev_pv_id = r_ev_pv.data.get("id", "") if r_ev_pv.status == 200 and isinstance(r_ev_pv.data, dict) else ""
    r_ev_rec_id = r_ev_rec.data.get("id", "") if r_ev_rec.status == 200 and isinstance(r_ev_rec.data, dict) else ""

    ev_wh_uid, ev_wh_tok = _register_temp(client, "p0_rc_evwh")
    b_wh_asd = client.command("role.binding", {"userId": ev_wh_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_asd_id, "enabled": True}, admin_tok) if r_ev_asd_id and ev_wh_uid else _EMPTY
    b_wh_pv = client.command("role.binding", {"userId": ev_wh_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_pv_id, "enabled": True}, admin_tok) if r_ev_pv_id and ev_wh_uid else _EMPTY
    k_ev_wh1 = f"p0-ev-wh-sp-{uuid.uuid4().hex}"
    up_wh1 = client.command("evidence.upload", {"mediaType": "application/pdf", "base64": PDF_B64, "purpose": "WAREHOUSE_RECEIPT"}, ev_wh_tok, idempotency_key=k_ev_wh1) if b_wh_asd.status == 200 else _EMPTY
    rc_wh1_b = _query_rc("evidence.upload", k_ev_wh1, ev_wh_tok)
    rev_wh_asd = client.command("role.binding", {"userId": ev_wh_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_asd_id, "enabled": False}, admin_tok) if r_ev_asd_id and ev_wh_uid else _EMPTY
    rc_wh1_only_pv = _query_rc("evidence.upload", k_ev_wh1, ev_wh_tok)

    ev_inv_uid, ev_inv_tok = _register_temp(client, "p0_rc_evinv")
    b_inv_pv = client.command("role.binding", {"userId": ev_inv_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_pv_id, "enabled": True}, admin_tok) if r_ev_pv_id and ev_inv_uid else _EMPTY
    b_inv_rec = client.command("role.binding", {"userId": ev_inv_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_rec_id, "enabled": True}, admin_tok) if r_ev_rec_id and ev_inv_uid else _EMPTY
    k_ev_inv1 = f"p0-ev-inv-sp-{uuid.uuid4().hex}"
    up_inv1 = client.command("evidence.upload", {"mediaType": "application/pdf", "base64": PDF_B64, "purpose": "INVOICE"}, ev_inv_tok, idempotency_key=k_ev_inv1) if b_inv_pv.status == 200 else _EMPTY
    rc_inv1_b = _query_rc("evidence.upload", k_ev_inv1, ev_inv_tok)
    # 仅保留 RECONCILIATION_READ（无 PAYMENT_VERIFY、无 AFTERSALES_DECIDE）-> 仍必 200 COMMITTED
    rev_inv_pv = client.command("role.binding", {"userId": ev_inv_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_pv_id, "enabled": False}, admin_tok) if r_ev_pv_id and ev_inv_uid else _EMPTY
    rc_inv1_only_rec = _query_rc("evidence.upload", k_ev_inv1, ev_inv_tok)
    # 切换为仅保留 AFTERSALES_DECIDE（撤 RECONCILIATION_READ）-> 必 403
    b_inv_asd = client.command("role.binding", {"userId": ev_inv_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_asd_id, "enabled": True}, admin_tok) if r_ev_asd_id and ev_inv_uid else _EMPTY
    rev_inv_rec = client.command("role.binding", {"userId": ev_inv_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_rec_id, "enabled": False}, admin_tok) if r_ev_rec_id and ev_inv_uid else _EMPTY
    rc_inv1_only_asd = _query_rc("evidence.upload", k_ev_inv1, ev_inv_tok)
    # 切换为仅保留 PAYMENT_VERIFY（撤 AFTERSALES_DECIDE，无 RECONCILIATION_READ）-> 必 200 COMMITTED
    rev_inv_asd = client.command("role.binding", {"userId": ev_inv_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_asd_id, "enabled": False}, admin_tok) if r_ev_asd_id and ev_inv_uid else _EMPTY
    rebind_inv_pv = client.command("role.binding", {"userId": ev_inv_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_ev_pv_id, "enabled": True}, admin_tok) if r_ev_pv_id and ev_inv_uid else _EMPTY
    rc_inv1_only_pv = _query_rc("evidence.upload", k_ev_inv1, ev_inv_tok)

    ev_ok = (
        up_inv.status == 200
        and up_wh.status == 200
        and _is_rc_status(rc_inv_b, "COMMITTED")
        and _is_rc_status(rc_wh_b, "COMMITTED")
        and ev_dl_inv_b.status == 200
        and ev_dl_wh_b.status == 200
        and ev_revoke.status == 200
        and _is_rc_status(rc_ev_pre, "NOT_FOUND")
        and rc_inv_a.status == 403
        and rc_wh_a.status == 403
        and ev_dl_inv_a.status == 404
        and ev_dl_inv_a.error_code == "NOT_FOUND"
        and ev_dl_wh_a.status == 404
        and ev_dl_wh_a.error_code == "NOT_FOUND"
        and b_wh_asd.status == 200
        and b_wh_pv.status == 200
        and up_wh1.status == 200
        and _is_rc_status(rc_wh1_b, "COMMITTED")
        and rev_wh_asd.status == 200
        and rc_wh1_only_pv.status == 403
        and b_inv_pv.status == 200
        and b_inv_rec.status == 200
        and up_inv1.status == 200
        and _is_rc_status(rc_inv1_b, "COMMITTED")
        and rev_inv_pv.status == 200
        and _is_rc_status(rc_inv1_only_rec, "COMMITTED")
        and b_inv_asd.status == 200
        and rev_inv_rec.status == 200
        and rc_inv1_only_asd.status == 403
        and rev_inv_asd.status == 200
        and rebind_inv_pv.status == 200
        and _is_rc_status(rc_inv1_only_pv, "COMMITTED")
    )
    results.append(_rec("SCENARIO:RECEIPT_EVIDENCE_COMMITTED_AUTHORITY", "GET_COMMAND_RECEIPTS,GET_EVIDENCE", "revoked_role_replay", "platform_ev_revokable,temp_ev_wh,temp_ev_inv", "GET", "/api/command-receipts?command=evidence.upload,/api/evidence/{id}", False, ev_ok, rc_inv_a.status if ev_ok else 500, rc_inv_a.error_code if ev_ok else "EVIDENCE_RECEIPT_AUTH_VIOLATION", f"EVIDENCE: up=({up_inv.status},{up_wh.status}), rcAfter=({rc_inv_a.status},{rc_wh_a.status}), directEvAfter=({ev_dl_inv_a.status},{ev_dl_wh_a.status}), whOnlyPv={rc_wh1_only_pv.status}, invOnlyRec={rc_inv1_only_rec.status}, invOnlyAsd={rc_inv1_only_asd.status}, invOnlyPv={rc_inv1_only_pv.status}"))

    # 3. OWNER_OR_MERCHANT_ANY（商家侧撤销拦截 + 买家本人 owner 分支 200 COMMITTED）
    oom_uid, oom_tok = _register_temp(client, "p0_rc_oom")
    oom_grant = client.command("merchant.member", {"merchantId": mx, "userId": oom_uid, "roles": ["CATALOG"]}, seller_x.token)
    oom_apt = client.command("appointment.request", {"lotId": fx.ids["published_clearance_id"], "requestedAt": (datetime.now(timezone.utc) + timedelta(hours=40)).replace(microsecond=0).isoformat().replace("+00:00", "Z"), "message": "OWNER_OR_MERCHANT_ANY回执验证"}, buyer_a.token)
    oom_apt_id = oom_apt.data.get("id", "") if isinstance(oom_apt.data, dict) else ""
    k_oom = f"p0-oom-{uuid.uuid4().hex}"
    oom_exec = client.command("appointment.cancel", {"appointmentId": oom_apt_id}, oom_tok, idempotency_key=k_oom)
    oom_before = _query_rc("appointment.cancel", k_oom, oom_tok)
    oom_revoke = client.command("merchant.member", {"merchantId": mx, "userId": oom_uid, "roles": []}, seller_x.token)
    oom_pre = _query_rc("appointment.cancel", f"nonexistent-{uuid.uuid4().hex}", oom_tok)
    oom_after = _query_rc("appointment.cancel", k_oom, oom_tok)
    oom_b_apt = client.command("appointment.request", {"lotId": fx.ids["published_clearance_id"], "requestedAt": (datetime.now(timezone.utc) + timedelta(hours=41)).replace(microsecond=0).isoformat().replace("+00:00", "Z"), "message": "OWNER_OR_MERCHANT_ANY买家分支验证"}, buyer_a.token)
    oom_b_apt_id = oom_b_apt.data.get("id", "") if isinstance(oom_b_apt.data, dict) else ""
    k_oom_b = f"p0-oom-buyer-{uuid.uuid4().hex}"
    oom_b_exec = client.command("appointment.cancel", {"appointmentId": oom_b_apt_id}, buyer_a.token, idempotency_key=k_oom_b)
    oom_b_own = _query_rc("appointment.cancel", k_oom_b, buyer_a.token)
    oom_b_other = _query_rc("appointment.cancel", k_oom_b, buyer_b_tok)
    oom_ok = (
        bool(oom_uid)
        and oom_grant.status == 200
        and oom_apt.status == 200
        and oom_exec.status == 200
        and _is_rc_status(oom_before, "COMMITTED")
        and oom_revoke.status == 200
        and _is_rc_status(oom_pre, "NOT_FOUND")
        and oom_after.status == 403
        and oom_b_apt.status == 200
        and oom_b_exec.status == 200
        and _is_rc_status(oom_b_own, "COMMITTED")
        and _is_rc_status(oom_b_other, "NOT_FOUND")
    )
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_OWNER_OR_MERCHANT_ANY", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_oom_staff,buyer_a", "GET", "/api/command-receipts?command=appointment.cancel", False, oom_ok, oom_after.status, oom_after.error_code, f"OWNER_OR_MERCHANT_ANY: mer(exec={oom_exec.status},before={oom_before.status},after={oom_after.status}), buyerOwner(exec={oom_b_exec.status},own={oom_b_own.status},other={oom_b_other.status})"))

    # 4. SUPPLIER_MEMBER（同属 sup_x 与临时 sup_tmp -> 执 dispatch.ship -> 移出 sup_x 保留 sup_tmp 穿透 preCheck -> 旧键必 403）
    sm_uid, sm_tok = _register_temp(client, "p0_rc_sup")
    sup_tmp = client.command("supplier.create", {"merchantId": mx, "name": "阶段0回执临时供应商", "contactName": "临时厂长", "contactPhone": "13911119999", "note": "仅回执验证"}, seller_x.token)
    sup_tmp_id = sup_tmp.data.get("id", "") if sup_tmp.status == 200 and isinstance(sup_tmp.data, dict) else ""
    sm_ord, _ = _place_order(client, buyer_a.token, fx.ids["offer_drop_a_id"], 2, "TEST", fx.meta["delivery_a"], fin_tok)
    sm_line = sm_ord["lines"][0]["lineId"] if sm_ord.get("lines") else ""
    sm_disp_id = ""
    sup_a_uid = fx.principals["supplier_member"].user_id
    k_sm = f"p0-sm-{uuid.uuid4().hex}"
    sm_exec = _EMPTY
    sm_before = _EMPTY
    sm_pre = _EMPTY
    sm_after = _EMPTY
    sm_revoke = _EMPTY
    try:
        m1 = client.command("supplier.setMembers", {"supplierId": sup_x, "memberUserIds": [sup_a_uid, sm_uid]}, seller_x.token)
        m2 = client.command("supplier.setMembers", {"supplierId": sup_tmp_id, "memberUserIds": [sm_uid]}, seller_x.token) if sup_tmp_id else _EMPTY
        disp_rows = client.query("dispatches", sm_tok, scope="supplier", supplier_id=sup_x)
        disp_id = next((d["id"] for d in (disp_rows.data.get("items", []) if disp_rows.status == 200 and isinstance(disp_rows.data, dict) else []) if d.get("orderId") == sm_ord.get("id")), "")
        sm_disp_id = disp_id
        if m1.status == 200 and m2.status == 200 and disp_id and sm_line:
            sm_exec = client.command("dispatch.ship", {"dispatchId": disp_id, "quantities": {sm_line: 1}, "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-RCSM-{uuid.uuid4().hex[:6]}"}, sm_tok, idempotency_key=k_sm)
            sm_before = _query_rc("dispatch.ship", k_sm, sm_tok)
        sm_revoke = client.command("supplier.setMembers", {"supplierId": sup_x, "memberUserIds": [sup_a_uid]}, seller_x.token)
        sm_pre = _query_rc("dispatch.ship", f"nonexistent-{uuid.uuid4().hex}", sm_tok)
        sm_after = _query_rc("dispatch.ship", k_sm, sm_tok)
    finally:
        client.command("supplier.setMembers", {"supplierId": sup_x, "memberUserIds": [sup_a_uid]}, seller_x.token)
    sm_ok = sm_exec.status == 200 and _is_rc_status(sm_before, "COMMITTED") and sm_revoke.status == 200 and _is_rc_status(sm_pre, "NOT_FOUND") and sm_after.status == 403
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_SUPPLIER_MEMBER", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_multi_supplier", "GET", "/api/command-receipts?command=dispatch.ship", False, sm_ok, sm_after.status, sm_after.error_code, f"SUPPLIER_MEMBER: exec={sm_exec.status}, before={sm_before.status}, revoke={sm_revoke.status}, preCheck={sm_pre.status}, after={sm_after.status}({sm_after.error_code})"))

    # 5. MERCHANT_OR_PLATFORM（商家侧 MX+MY 撤销 MX + 平台侧 FINANCE+MY 撤销 FINANCE 穿透 preCheck 拦截旧键 403）
    mop_uid, mop_tok = _register_temp(client, "p0_rc_mop")
    mop_gx = client.command("merchant.member", {"merchantId": mx, "userId": mop_uid, "roles": ["AFTERSALES"]}, seller_x.token)
    mop_gy = client.command("merchant.member", {"merchantId": my, "userId": mop_uid, "roles": ["AFTERSALES"]}, seller_y.token)
    mop_ord, _ = _place_order(client, buyer_a.token, fx.ids["offer_editable_id"], 2, "TEST", fx.meta["delivery_a"], fin_tok)
    mop_line = mop_ord["lines"][0]["lineId"] if mop_ord.get("lines") else ""
    mop_as = client.command("aftersales.open", {"orderId": mop_ord.get("id", ""), "type": "REFUND_ONLY", "quantities": {mop_line: 1}, "includeFreight": False, "reason": "MERCHANT_OR_PLATFORM回执验证", "evidenceIds": [fx.ids["buyer_a_as_ev"]]}, buyer_a.token) if mop_line else _EMPTY
    mop_as_id = mop_as.data.get("id", "") if mop_as.status == 200 and isinstance(mop_as.data, dict) else ""
    mop_app = client.command("aftersales.review", {"afterSalesId": mop_as_id, "approve": True, "reason": "同意"}, seller_x.token) if mop_as_id else _EMPTY
    k_mop = f"p0-mop-{uuid.uuid4().hex}"
    mop_exec = client.command("refund.request", {"afterSalesId": mop_as_id}, mop_tok, idempotency_key=k_mop) if mop_app.status == 200 else _EMPTY
    mop_before = _query_rc("refund.request", k_mop, mop_tok)
    mop_revoke = client.command("merchant.member", {"merchantId": mx, "userId": mop_uid, "roles": []}, seller_x.token)
    mop_pre = _query_rc("refund.request", f"nonexistent-{uuid.uuid4().hex}", mop_tok)
    mop_after = _query_rc("refund.request", k_mop, mop_tok)

    # 5b. MERCHANT_OR_PLATFORM 平台侧分支（仅持平台 FINANCE + MY AFTERSALES，非 MX 成员 -> 对 MX 执 refund.request -> 查 200 COMMITTED -> 撤 FINANCE 留 MY 穿透 preCheck -> 查旧键必 403）
    mopp_uid, mopp_tok = _register_temp(client, "p0_rc_mopp")
    mopp_gp = client.command("platform.roles", {"userId": mopp_uid, "roles": ["FINANCE"]}, admin_tok)
    mopp_gy = client.command("merchant.member", {"merchantId": my, "userId": mopp_uid, "roles": ["AFTERSALES"]}, seller_y.token)
    mopp_ord, _ = _place_order(client, buyer_a.token, fx.ids["offer_editable_id"], 2, "TEST", fx.meta["delivery_a"], fin_tok)
    mopp_line = mopp_ord["lines"][0]["lineId"] if mopp_ord.get("lines") else ""
    mopp_as = client.command("aftersales.open", {"orderId": mopp_ord.get("id", ""), "type": "REFUND_ONLY", "quantities": {mopp_line: 1}, "includeFreight": False, "reason": "MERCHANT_OR_PLATFORM平台分支验证", "evidenceIds": [fx.ids["buyer_a_as_ev"]]}, buyer_a.token) if mopp_line else _EMPTY
    mopp_as_id = mopp_as.data.get("id", "") if mopp_as.status == 200 and isinstance(mopp_as.data, dict) else ""
    mopp_app = client.command("aftersales.review", {"afterSalesId": mopp_as_id, "approve": True, "reason": "同意"}, seller_x.token) if mopp_as_id else _EMPTY
    k_mopp = f"p0-mopp-{uuid.uuid4().hex}"
    mopp_exec = client.command("refund.request", {"afterSalesId": mopp_as_id}, mopp_tok, idempotency_key=k_mopp) if mopp_app.status == 200 else _EMPTY
    mopp_before = _query_rc("refund.request", k_mopp, mopp_tok)
    mopp_revoke = client.command("platform.roles", {"userId": mopp_uid, "roles": []}, admin_tok)
    mopp_pre = _query_rc("refund.request", f"nonexistent-{uuid.uuid4().hex}", mopp_tok)
    mopp_after = _query_rc("refund.request", k_mopp, mopp_tok)
    mop_ok = (
        mop_gx.status == 200
        and mop_gy.status == 200
        and mop_exec.status == 200
        and _is_rc_status(mop_before, "COMMITTED")
        and mop_revoke.status == 200
        and _is_rc_status(mop_pre, "NOT_FOUND")
        and mop_after.status == 403
        and mopp_gp.status == 200
        and mopp_gy.status == 200
        and mopp_exec.status == 200
        and _is_rc_status(mopp_before, "COMMITTED")
        and mopp_revoke.status == 200
        and _is_rc_status(mopp_pre, "NOT_FOUND")
        and mopp_after.status == 403
    )
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_MERCHANT_OR_PLATFORM", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_multi_as_staff,temp_plat_fin", "GET", "/api/command-receipts?command=refund.request", False, mop_ok, mop_after.status if mop_ok else mopp_after.status, mop_after.error_code, f"MERCHANT_OR_PLATFORM: mer(exec={mop_exec.status},before={mop_before.status},after={mop_after.status}), plat(exec={mopp_exec.status},before={mopp_before.status},pre={mopp_pre.status},after={mopp_after.status})"))

    # 6. MERCHANT_OR_SUPPLIER（商家侧 MX+MY 撤销 MX + 供应商侧 sup_x+sup_tmp 移出 sup_x 保留 sup_tmp 穿透 preCheck 拦截旧键 403）
    mos_ship_id = sm_exec.data.get("id", "") if sm_exec.status == 200 and isinstance(sm_exec.data, dict) else ""
    mos_uid, mos_tok = _register_temp(client, "p0_rc_mos")
    mos_gx = client.command("merchant.member", {"merchantId": mx, "userId": mos_uid, "roles": ["FULFILLMENT"]}, seller_x.token)
    mos_gy = client.command("merchant.member", {"merchantId": my, "userId": mos_uid, "roles": ["FULFILLMENT"]}, seller_y.token)
    k_mos = f"p0-mos-{uuid.uuid4().hex}"
    mos_exec = client.command("shipment.correctTracking", {"shipmentId": mos_ship_id, "carrier": "顺丰速运", "carrierCode": "SF", "trackingNo": f"SF-MOS-{uuid.uuid4().hex[:6]}", "reason": "MERCHANT_OR_SUPPLIER回执验证"}, mos_tok, idempotency_key=k_mos) if mos_ship_id else _EMPTY
    mos_before = _query_rc("shipment.correctTracking", k_mos, mos_tok)
    mos_revoke = client.command("merchant.member", {"merchantId": mx, "userId": mos_uid, "roles": []}, seller_x.token)
    mos_pre = _query_rc("shipment.correctTracking", f"nonexistent-{uuid.uuid4().hex}", mos_tok)
    mos_after = _query_rc("shipment.correctTracking", k_mos, mos_tok)

    # 6b. MERCHANT_OR_SUPPLIER 供应商精确归属分支（同属 sup_x 与 sup_tmp，无任何商家角色 -> 对 sup_x 包裹改单号 -> 移出 sup_x 留 sup_tmp 穿透 preCheck -> 旧键必 403）
    moss_uid, moss_tok = _register_temp(client, "p0_rc_moss")
    k_moss = f"p0-moss-{uuid.uuid4().hex}"
    moss_exec = _EMPTY
    moss_before = _EMPTY
    moss_revoke = _EMPTY
    moss_pre = _EMPTY
    moss_after = _EMPTY
    try:
        ms1 = client.command("supplier.setMembers", {"supplierId": sup_x, "memberUserIds": [sup_a_uid, moss_uid]}, seller_x.token)
        ms2 = client.command("supplier.setMembers", {"supplierId": sup_tmp_id, "memberUserIds": [moss_uid]}, seller_x.token) if sup_tmp_id else _EMPTY
        moss_ship = client.command("dispatch.ship", {"dispatchId": sm_disp_id, "quantities": {sm_line: 1}, "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-MOSS0-{uuid.uuid4().hex[:6]}"}, moss_tok) if (ms1.status == 200 and ms2.status == 200 and sm_disp_id and sm_line) else _EMPTY
        moss_ship_id = moss_ship.data.get("id", "") if moss_ship.status == 200 and isinstance(moss_ship.data, dict) else ""
        if moss_ship_id:
            moss_exec = client.command("shipment.correctTracking", {"shipmentId": moss_ship_id, "carrier": "京东物流", "carrierCode": "JD", "trackingNo": f"JD-MOSS-{uuid.uuid4().hex[:6]}", "reason": "供应商精确归属回执验证"}, moss_tok, idempotency_key=k_moss)
            moss_before = _query_rc("shipment.correctTracking", k_moss, moss_tok)
        moss_revoke = client.command("supplier.setMembers", {"supplierId": sup_x, "memberUserIds": [sup_a_uid]}, seller_x.token)
        moss_pre = _query_rc("shipment.correctTracking", f"nonexistent-{uuid.uuid4().hex}", moss_tok)
        moss_after = _query_rc("shipment.correctTracking", k_moss, moss_tok)
    finally:
        client.command("supplier.setMembers", {"supplierId": sup_x, "memberUserIds": [sup_a_uid]}, seller_x.token)
    mos_ok = (
        mos_gx.status == 200
        and mos_gy.status == 200
        and mos_exec.status == 200
        and _is_rc_status(mos_before, "COMMITTED")
        and mos_revoke.status == 200
        and _is_rc_status(mos_pre, "NOT_FOUND")
        and mos_after.status == 403
        and moss_exec.status == 200
        and _is_rc_status(moss_before, "COMMITTED")
        and moss_revoke.status == 200
        and _is_rc_status(moss_pre, "NOT_FOUND")
        and moss_after.status == 403
    )
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_MERCHANT_OR_SUPPLIER", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_multi_ful_staff,temp_multi_sup_corr", "GET", "/api/command-receipts?command=shipment.correctTracking", False, mos_ok, mos_after.status if mos_ok else moss_after.status, mos_after.error_code, f"MERCHANT_OR_SUPPLIER: mer(exec={mos_exec.status},after={mos_after.status}), supExact(exec={moss_exec.status},before={moss_before.status},pre={moss_pre.status},after={moss_after.status})"))

    # 7. ROLE_SCOPE（商家侧 MX+MY 撤销 MX + 平台侧 ROLE_ADMIN+MX 撤销 ROLE_ADMIN 留 MX 穿透 preCheck 拦截旧平台键 403）
    rs_uid, rs_tok = _register_temp(client, "p0_rc_rs")
    rs_rx = client.command("role.create", {"scopeType": "MERCHANT", "scopeId": mx, "code": f"P0_RSMX_{uuid.uuid4().hex[:6].upper()}", "name": "临时MX员管", "permissions": ["merchant.staff.manage", "merchant.inventory.read"]}, seller_x.token)
    rs_ry = client.command("role.create", {"scopeType": "MERCHANT", "scopeId": my, "code": f"P0_RSMY_{uuid.uuid4().hex[:6].upper()}", "name": "临时MY员管", "permissions": ["merchant.staff.manage", "merchant.inventory.read"]}, seller_y.token)
    rs_rx_id = rs_rx.data.get("id", "") if rs_rx.status == 200 and isinstance(rs_rx.data, dict) else ""
    rs_ry_id = rs_ry.data.get("id", "") if rs_ry.status == 200 and isinstance(rs_ry.data, dict) else ""
    rs_bx = client.command("role.binding", {"userId": rs_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": rs_rx_id, "enabled": True}, seller_x.token)
    rs_by = client.command("role.binding", {"userId": rs_uid, "scopeType": "MERCHANT", "scopeId": my, "roleId": rs_ry_id, "enabled": True}, seller_y.token)
    k_rs = f"p0-rs-{uuid.uuid4().hex}"
    rs_exec = client.command("role.create", {"scopeType": "MERCHANT", "scopeId": mx, "code": f"P0_RSSUB_{uuid.uuid4().hex[:6].upper()}", "name": "阶段0回执子集角色", "permissions": ["merchant.inventory.read"]}, rs_tok, idempotency_key=k_rs)
    rs_before = _query_rc("role.create", k_rs, rs_tok)
    rs_revoke = client.command("role.binding", {"userId": rs_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": rs_rx_id, "enabled": False}, seller_x.token)
    rs_pre = _query_rc("role.create", f"nonexistent-{uuid.uuid4().hex}", rs_tok)
    rs_after = _query_rc("role.create", k_rs, rs_tok)

    # 7b. ROLE_SCOPE 平台作用域分支（同持 ROLE_ADMIN + 商家 MERCHANT_STAFF_MANAGE -> 提交平台 role.create -> 撤 ROLE_ADMIN 留商家员管穿透 preCheck -> 查平台旧键必 403）
    plat_roles_q = client.query("roles", admin_tok, scope="platform")
    plat_roles_items = plat_roles_q.data.get("items", []) if plat_roles_q.status == 200 and isinstance(plat_roles_q.data, dict) else []
    admin_role_id = next((r["id"] for r in plat_roles_items if r.get("code") == "ADMIN" and r.get("scopeType") == "PLATFORM"), "")
    rsp_uid, rsp_tok = _register_temp(client, "p0_rc_rsp")
    k_rsp = f"p0-rsp-{uuid.uuid4().hex}"
    rsp_ba = _EMPTY
    rsp_bm = _EMPTY
    rsp_exec = _EMPTY
    rsp_before = _EMPTY
    rsp_revoke = _EMPTY
    rsp_pre = _EMPTY
    rsp_after = _EMPTY
    try:
        if admin_role_id and rs_rx_id:
            rsp_ba = client.command("role.binding", {"userId": rsp_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": admin_role_id, "enabled": True}, admin_tok)
            rsp_bm = client.command("role.binding", {"userId": rsp_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": rs_rx_id, "enabled": True}, seller_x.token)
            if rsp_ba.status == 200 and rsp_bm.status == 200:
                rsp_exec = client.command("role.create", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_RSP_{uuid.uuid4().hex[:6].upper()}", "name": "阶段0平台回执角色", "permissions": ["platform.order.read"]}, rsp_tok, idempotency_key=k_rsp)
                rsp_before = _query_rc("role.create", k_rsp, rsp_tok)
            rsp_revoke = client.command("role.binding", {"userId": rsp_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": admin_role_id, "enabled": False}, admin_tok)
            rsp_pre = _query_rc("role.create", f"nonexistent-{uuid.uuid4().hex}", rsp_tok)
            rsp_after = _query_rc("role.create", k_rsp, rsp_tok)
    finally:
        if admin_role_id and rsp_uid:
            client.command("role.binding", {"userId": rsp_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": admin_role_id, "enabled": False}, admin_tok)
    rs_ok = (
        rs_bx.status == 200
        and rs_by.status == 200
        and rs_exec.status == 200
        and _is_rc_status(rs_before, "COMMITTED")
        and rs_revoke.status == 200
        and _is_rc_status(rs_pre, "NOT_FOUND")
        and rs_after.status == 403
        and bool(admin_role_id)
        and rsp_ba.status == 200
        and rsp_bm.status == 200
        and rsp_exec.status == 200
        and _is_rc_status(rsp_before, "COMMITTED")
        and rsp_revoke.status == 200
        and _is_rc_status(rsp_pre, "NOT_FOUND")
        and rsp_after.status == 403
    )
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_ROLE_SCOPE", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_multi_staff_mgr,temp_plat_admin_rev", "GET", "/api/command-receipts?command=role.create", False, rs_ok, rs_after.status if rs_ok else rsp_after.status, rs_after.error_code, f"ROLE_SCOPE: mer(exec={rs_exec.status},after={rs_after.status}), plat(exec={rsp_exec.status},before={rsp_before.status},pre={rsp_pre.status},after={rsp_after.status})"))

    # 8. LISTING_REVIEW / LISTING_SUSPEND / LISTING_RESUBMIT（批发 + 清仓双场景对称拆权 + LISTING_SUSPEND 平台目录管理分支）
    tmp_wh = client.command(
        "wholesale.create",
        {
            "merchantId": mx, "spuId": f"spu-p0-rcl-{uuid.uuid4().hex[:6]}", "skuCode": f"SKU-P0-RCL-{uuid.uuid4().hex[:6]}",
            "title": "阶段0挂牌回执验证批发品", "category": "GENERAL", "unit": "件", "minOrderQty": 1, "purchaseStep": 1,
            "tiers": [{"threshold": 1, "unitPriceCents": 600}], "mixedGroupId": "", "deliveryMethods": ["SHIP"],
            "deliveryFeeCents": 0, "description": "供挂牌3类回执复核验证", "images": [fx.ids["mx_prod_img"]], "stock": 10,
        },
        seller_x.token,
    )
    tmp_wh_id = tmp_wh.data.get("id", "") if tmp_wh.status == 200 and isinstance(tmp_wh.data, dict) else ""
    tmp_wh_ver = tmp_wh.data.get("version", 0) if tmp_wh.status == 200 and isinstance(tmp_wh.data, dict) else 0

    tmp_clr = client.command(
        "clearance.create",
        {
            "merchantId": mx, "title": "阶段0挂牌回执验证清仓品", "category": "EQUIPMENT", "saleMode": "PIECE",
            "assets": [{"assetRef": f"P0-RCCLR-{uuid.uuid4().hex[:6]}", "name": "测试清仓柜", "quantity": 4, "unit": "台"}],
            "priceCents": 8800, "negotiable": False,
            "disclosure": {
                "condition": "USED_EQUIPMENT", "defects": "无瑕疵", "manufactureYear": 2024, "publicLocation": "杭州测试仓",
                "images": [fx.ids["mx_prod_img"]], "handoverTerms": "快递直发", "afterSalesTerms": "仅测试", "policyVersion": "p0-1",
            },
            "deliveryMethods": ["SHIP"], "deliveryFeeCents": 200,
            "expiresAt": (datetime.now(timezone.utc) + timedelta(hours=72)).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        },
        seller_x.token,
    )
    tmp_clr_id = tmp_clr.data.get("id", "") if tmp_clr.status == 200 and isinstance(tmp_clr.data, dict) else ""
    tmp_clr_ver = tmp_clr.data.get("version", 0) if tmp_clr.status == 200 and isinstance(tmp_clr.data, dict) else 0

    # 8a. LISTING_REVIEW（WHOLESALE 撤批发留清仓 403 + CLEARANCE 撤清仓留批发 403）
    lr_uid, lr_tok = _register_temp(client, "p0_rc_lrev")
    r_pclr = client.command("role.create", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_RCPCLR_{uuid.uuid4().hex[:6].upper()}", "name": "临时清仓审", "permissions": ["platform.clearance.review"]}, admin_tok)
    r_pwh = client.command("role.create", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_RCPWH_{uuid.uuid4().hex[:6].upper()}", "name": "临时批发审", "permissions": ["platform.wholesale.review"]}, admin_tok)
    r_pclr_id = r_pclr.data.get("id", "") if r_pclr.status == 200 and isinstance(r_pclr.data, dict) else ""
    r_pwh_id = r_pwh.data.get("id", "") if r_pwh.status == 200 and isinstance(r_pwh.data, dict) else ""
    b_pclr = client.command("role.binding", {"userId": lr_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pclr_id, "enabled": True}, admin_tok)
    b_pwh = client.command("role.binding", {"userId": lr_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pwh_id, "enabled": True}, admin_tok)
    k_lrev = f"p0-lrev-{uuid.uuid4().hex}"
    lrev_exec = client.command("listing.review", {"listingId": tmp_wh_id, "expectedContentVersion": tmp_wh_ver, "approve": True, "reason": "回执测试通过"}, lr_tok, idempotency_key=k_lrev)
    lrev_before = _query_rc("listing.review", k_lrev, lr_tok)
    lrev_revoke = client.command("role.binding", {"userId": lr_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pwh_id, "enabled": False}, admin_tok)
    lrev_pre = _query_rc("listing.review", f"nonexistent-{uuid.uuid4().hex}", lr_tok)
    lrev_after = _query_rc("listing.review", k_lrev, lr_tok)

    lr_c_uid, lr_c_tok = _register_temp(client, "p0_rc_lrevc")
    b_pclr_c = client.command("role.binding", {"userId": lr_c_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pclr_id, "enabled": True}, admin_tok) if r_pclr_id and lr_c_uid else _EMPTY
    b_pwh_c = client.command("role.binding", {"userId": lr_c_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pwh_id, "enabled": True}, admin_tok) if r_pwh_id and lr_c_uid else _EMPTY
    k_lrev_c = f"p0-lrev-clr-{uuid.uuid4().hex}"
    lrev_c_exec = client.command("listing.review", {"listingId": tmp_clr_id, "expectedContentVersion": tmp_clr_ver, "approve": True, "reason": "清仓回执测试通过"}, lr_c_tok, idempotency_key=k_lrev_c) if tmp_clr_id and b_pclr_c.status == 200 else _EMPTY
    lrev_c_before = _query_rc("listing.review", k_lrev_c, lr_c_tok)
    lrev_c_revoke = client.command("role.binding", {"userId": lr_c_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pclr_id, "enabled": False}, admin_tok) if r_pclr_id and lr_c_uid else _EMPTY
    lrev_c_pre = _query_rc("listing.review", f"nonexistent-{uuid.uuid4().hex}", lr_c_tok)
    lrev_c_after = _query_rc("listing.review", k_lrev_c, lr_c_tok)

    lrev_ok = (
        b_pclr.status == 200 and b_pwh.status == 200 and lrev_exec.status == 200
        and _is_rc_status(lrev_before, "COMMITTED") and lrev_revoke.status == 200
        and _is_rc_status(lrev_pre, "NOT_FOUND") and lrev_after.status == 403
        and b_pclr_c.status == 200 and b_pwh_c.status == 200 and lrev_c_exec.status == 200
        and _is_rc_status(lrev_c_before, "COMMITTED") and lrev_c_revoke.status == 200
        and _is_rc_status(lrev_c_pre, "NOT_FOUND") and lrev_c_after.status == 403
    )
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_LISTING_REVIEW", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_split_reviewer,temp_split_clr_reviewer", "GET", "/api/command-receipts?command=listing.review", False, lrev_ok, lrev_after.status if lrev_ok else lrev_c_after.status, lrev_after.error_code, f"LISTING_REVIEW: wh(exec={lrev_exec.status},after={lrev_after.status}), clr(exec={lrev_c_exec.status},before={lrev_c_before.status},pre={lrev_c_pre.status},after={lrev_c_after.status})"))

    # 8b & 8c. LISTING_SUSPEND（商家侧批发+清仓双场景拆分 + 平台侧 PLATFORM_CATALOG_MANAGE 分支）+ LISTING_RESUBMIT（批发+清仓双场景拆分）
    ls_uid, ls_tok = _register_temp(client, "p0_rc_lsus")
    r_mclr = client.command("role.create", {"scopeType": "MERCHANT", "scopeId": mx, "code": f"P0_RCMCLR_{uuid.uuid4().hex[:6].upper()}", "name": "临时清仓编", "permissions": ["merchant.clearance.edit"]}, seller_x.token)
    r_mwh = client.command("role.create", {"scopeType": "MERCHANT", "scopeId": mx, "code": f"P0_RCMWH_{uuid.uuid4().hex[:6].upper()}", "name": "临时批发编", "permissions": ["merchant.wholesale.edit"]}, seller_x.token)
    r_mclr_id = r_mclr.data.get("id", "") if r_mclr.status == 200 and isinstance(r_mclr.data, dict) else ""
    r_mwh_id = r_mwh.data.get("id", "") if r_mwh.status == 200 and isinstance(r_mwh.data, dict) else ""
    b_mclr = client.command("role.binding", {"userId": ls_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": r_mclr_id, "enabled": True}, seller_x.token)
    b_mwh = client.command("role.binding", {"userId": ls_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": r_mwh_id, "enabled": True}, seller_x.token)
    k_lsus, k_lres = f"p0-lsus-{uuid.uuid4().hex}", f"p0-lres-{uuid.uuid4().hex}"
    lsus_exec = client.command("listing.suspend", {"listingId": tmp_wh_id, "reason": "回执测试下架"}, ls_tok, idempotency_key=k_lsus)
    lsus_before = _query_rc("listing.suspend", k_lsus, ls_tok)
    lres_exec = client.command("listing.resubmit", {"listingId": tmp_wh_id}, ls_tok, idempotency_key=k_lres)
    lres_before = _query_rc("listing.resubmit", k_lres, ls_tok)
    ls_revoke = client.command("role.binding", {"userId": ls_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": r_mwh_id, "enabled": False}, seller_x.token)
    lsus_pre = _query_rc("listing.suspend", f"nonexistent-{uuid.uuid4().hex}", ls_tok)
    lsus_after = _query_rc("listing.suspend", k_lsus, ls_tok)
    lres_pre = _query_rc("listing.resubmit", f"nonexistent-{uuid.uuid4().hex}", ls_tok)
    lres_after = _query_rc("listing.resubmit", k_lres, ls_tok)

    # 8b/8c 清仓对称链路：撤清仓编辑留批发编辑穿透 preCheck -> 查旧清仓下架/重提回执必 403
    ls_c_uid, ls_c_tok = _register_temp(client, "p0_rc_lsusc")
    b_mclr_c = client.command("role.binding", {"userId": ls_c_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": r_mclr_id, "enabled": True}, seller_x.token) if r_mclr_id and ls_c_uid else _EMPTY
    b_mwh_c = client.command("role.binding", {"userId": ls_c_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": r_mwh_id, "enabled": True}, seller_x.token) if r_mwh_id and ls_c_uid else _EMPTY
    k_lsus_c, k_lres_c = f"p0-lsus-clr-{uuid.uuid4().hex}", f"p0-lres-clr-{uuid.uuid4().hex}"
    lsus_c_exec = client.command("listing.suspend", {"listingId": tmp_clr_id, "reason": "清仓回执测试下架"}, ls_c_tok, idempotency_key=k_lsus_c) if tmp_clr_id and b_mclr_c.status == 200 else _EMPTY
    lsus_c_before = _query_rc("listing.suspend", k_lsus_c, ls_c_tok)
    lres_c_exec = client.command("listing.resubmit", {"listingId": tmp_clr_id}, ls_c_tok, idempotency_key=k_lres_c) if lsus_c_exec.status == 200 else _EMPTY
    lres_c_before = _query_rc("listing.resubmit", k_lres_c, ls_c_tok)
    ls_c_revoke = client.command("role.binding", {"userId": ls_c_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": r_mclr_id, "enabled": False}, seller_x.token) if r_mclr_id and ls_c_uid else _EMPTY
    lsus_c_pre = _query_rc("listing.suspend", f"nonexistent-{uuid.uuid4().hex}", ls_c_tok)
    lsus_c_after = _query_rc("listing.suspend", k_lsus_c, ls_c_tok)
    lres_c_pre = _query_rc("listing.resubmit", f"nonexistent-{uuid.uuid4().hex}", ls_c_tok)
    lres_c_after = _query_rc("listing.resubmit", k_lres_c, ls_c_tok)

    # 8b2. LISTING_SUSPEND 平台侧分支（持平台 PLATFORM_CATALOG_MANAGE + 商家 MY 清仓编辑，非 MX 成员 -> 下架 MX 新批发品 -> 撤平台目录权留 MY 清仓编辑穿透 preCheck -> 查旧键必 403）
    tmp_wh2 = client.command(
        "wholesale.create",
        {
            "merchantId": mx, "spuId": f"spu-p0-rclp-{uuid.uuid4().hex[:6]}", "skuCode": f"SKU-P0-RCLP-{uuid.uuid4().hex[:6]}",
            "title": "阶段0平台下架回执批发品", "category": "GENERAL", "unit": "件", "minOrderQty": 1, "purchaseStep": 1,
            "tiers": [{"threshold": 1, "unitPriceCents": 600}], "mixedGroupId": "", "deliveryMethods": ["SHIP"],
            "deliveryFeeCents": 0, "description": "供LISTING_SUSPEND平台分支验证", "images": [fx.ids["mx_prod_img"]], "stock": 10,
        },
        seller_x.token,
    )
    tmp_wh2_id = tmp_wh2.data.get("id", "") if tmp_wh2.status == 200 and isinstance(tmp_wh2.data, dict) else ""
    tmp_wh2_ver = tmp_wh2.data.get("version", 0) if tmp_wh2.status == 200 and isinstance(tmp_wh2.data, dict) else 0
    tmp_wh2_app = client.command("listing.review", {"listingId": tmp_wh2_id, "expectedContentVersion": tmp_wh2_ver, "approve": True, "reason": "通过"}, fx.token("platform_reviewer")) if tmp_wh2_id else _EMPTY
    lsp_uid, lsp_tok = _register_temp(client, "p0_rc_lsusp")
    r_pcat_s = client.command("role.create", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_RCPSUS_{uuid.uuid4().hex[:6].upper()}", "name": "临时下架目录管", "permissions": ["platform.catalog.manage"]}, admin_tok)
    r_pcat_s_id = r_pcat_s.data.get("id", "") if r_pcat_s.status == 200 and isinstance(r_pcat_s.data, dict) else ""
    b_pcat_s = client.command("role.binding", {"userId": lsp_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pcat_s_id, "enabled": True}, admin_tok)
    b_my_clr = client.command("merchant.member", {"merchantId": my, "userId": lsp_uid, "roles": ["CATALOG"]}, seller_y.token)
    k_lsp = f"p0-lsusp-{uuid.uuid4().hex}"
    lsp_exec = client.command("listing.suspend", {"listingId": tmp_wh2_id, "reason": "平台目录管理回执下架"}, lsp_tok, idempotency_key=k_lsp) if tmp_wh2_app.status == 200 else _EMPTY
    lsp_before = _query_rc("listing.suspend", k_lsp, lsp_tok)
    lsp_revoke = client.command("role.binding", {"userId": lsp_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pcat_s_id, "enabled": False}, admin_tok)
    lsp_pre = _query_rc("listing.suspend", f"nonexistent-{uuid.uuid4().hex}", lsp_tok)
    lsp_after = _query_rc("listing.suspend", k_lsp, lsp_tok)

    lsus_ok = (
        b_mclr.status == 200
        and b_mwh.status == 200
        and lsus_exec.status == 200
        and _is_rc_status(lsus_before, "COMMITTED")
        and ls_revoke.status == 200
        and _is_rc_status(lsus_pre, "NOT_FOUND")
        and lsus_after.status == 403
        and b_mclr_c.status == 200
        and b_mwh_c.status == 200
        and lsus_c_exec.status == 200
        and _is_rc_status(lsus_c_before, "COMMITTED")
        and ls_c_revoke.status == 200
        and _is_rc_status(lsus_c_pre, "NOT_FOUND")
        and lsus_c_after.status == 403
        and b_pcat_s.status == 200
        and b_my_clr.status == 200
        and lsp_exec.status == 200
        and _is_rc_status(lsp_before, "COMMITTED")
        and lsp_revoke.status == 200
        and _is_rc_status(lsp_pre, "NOT_FOUND")
        and lsp_after.status == 403
    )
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_LISTING_SUSPEND", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_split_mer_editor,temp_split_clr_editor,temp_plat_catalog_sus", "GET", "/api/command-receipts?command=listing.suspend", False, lsus_ok, lsus_after.status if lsus_ok else lsus_c_after.status, lsus_after.error_code, f"LISTING_SUSPEND: wh(exec={lsus_exec.status},after={lsus_after.status}), clr(exec={lsus_c_exec.status},before={lsus_c_before.status},pre={lsus_c_pre.status},after={lsus_c_after.status}), plat(exec={lsp_exec.status},after={lsp_after.status})"))

    lres_ok = (
        b_mclr.status == 200 and b_mwh.status == 200 and lres_exec.status == 200
        and _is_rc_status(lres_before, "COMMITTED") and ls_revoke.status == 200
        and _is_rc_status(lres_pre, "NOT_FOUND") and lres_after.status == 403
        and b_mclr_c.status == 200 and b_mwh_c.status == 200 and lres_c_exec.status == 200
        and _is_rc_status(lres_c_before, "COMMITTED") and ls_c_revoke.status == 200
        and _is_rc_status(lres_c_pre, "NOT_FOUND") and lres_c_after.status == 403
    )
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_LISTING_RESUBMIT", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_split_mer_editor,temp_split_clr_editor", "GET", "/api/command-receipts?command=listing.resubmit", False, lres_ok, lres_after.status if lres_ok else lres_c_after.status, lres_after.error_code, f"LISTING_RESUBMIT: wh(exec={lres_exec.status},after={lres_after.status}), clr(exec={lres_c_exec.status},before={lres_c_before.status},pre={lres_c_pre.status},after={lres_c_after.status})"))

    # 9. SELF（提交 SELF 回执 -> 本人 200 COMMITTED，他人同 key 不泄漏返回 200 NOT_FOUND，本人登出/禁用后拦截）
    self_uid, self_tok = _register_temp(client, "p0_rc_self")
    k_self = f"p0-self-{uuid.uuid4().hex}"
    self_exec = client.command("invoice.profileSave", {"invoiceType": "NORMAL", "buyerKind": "PERSONAL", "title": "阶段0自查回执抬头", "email": "self@example.com"}, self_tok, idempotency_key=k_self)
    self_own = _query_rc("invoice.profileSave", k_self, self_tok)
    self_other = _query_rc("invoice.profileSave", k_self, buyer_b_tok)
    self_dis = client.command("platform.userStatus", {"userId": self_uid, "enabled": False, "reason": "验证SELF回执禁用拦截"}, admin_tok)
    self_after = _query_rc("invoice.profileSave", k_self, self_tok)
    self_ok = (
        self_exec.status == 200
        and _is_rc_status(self_own, "COMMITTED")
        and _is_rc_status(self_other, "NOT_FOUND")
        and self_dis.status == 200
        and self_after.status == 403
        and self_after.error_code == "ACCOUNT_DISABLED"
    )
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_SELF_BOUNDARY", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_self_user,buyer_b", "GET", "/api/command-receipts?command=invoice.profileSave", False, self_ok, self_after.status, self_after.error_code, f"SELF: exec={self_exec.status}, own={self_own.status}/COMMITTED, other={self_other.status}/NOT_FOUND, afterDisable={self_after.status}({self_after.error_code})"))

    # 10. PLATFORM_ADMIN（已提交回执本人 200 COMMITTED，非 ADMIN 查同键 403）
    k_pa = f"p0-pa-{uuid.uuid4().hex}"
    pa_exec = client.command("platform.roles", {"userId": fx.principals["platform_support"].user_id, "roles": ["SUPPORT"]}, admin_tok, idempotency_key=k_pa)
    pa_own = _query_rc("platform.roles", k_pa, admin_tok)
    pa_non = _query_rc("platform.roles", k_pa, fin_tok)
    pa_ok = pa_exec.status == 200 and _is_rc_status(pa_own, "COMMITTED") and pa_non.status == 403
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_PLATFORM_ADMIN", "GET_COMMAND_RECEIPTS", "restricted_role", "platform_admin,platform_finance", "GET", "/api/command-receipts?command=platform.roles", False, pa_ok, pa_non.status, pa_non.error_code, f"PLATFORM_ADMIN: exec={pa_exec.status}, own={pa_own.status}, nonAdmin={pa_non.status}({pa_non.error_code})"))

    # 11. PLATFORM_ANY（提交 category.save 回执 -> 撤销 PLATFORM_CATALOG_MANAGE -> 查旧键必 403）
    pany_uid, pany_tok = _register_temp(client, "p0_rc_pany")
    r_pcat = client.command("role.create", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_RCPCAT_{uuid.uuid4().hex[:6].upper()}", "name": "临时类目管理", "permissions": ["platform.catalog.manage"]}, admin_tok)
    r_pcat_id = r_pcat.data.get("id", "") if r_pcat.status == 200 and isinstance(r_pcat.data, dict) else ""
    b_pcat = client.command("role.binding", {"userId": pany_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pcat_id, "enabled": True}, admin_tok)
    k_pany = f"p0-pany-{uuid.uuid4().hex}"
    pany_exec = client.command("category.save", {"code": "GENERAL", "name": "日用百货", "parentCode": "", "scenes": ["WHOLESALE", "CLEARANCE"], "sortOrder": 10, "enabled": True}, pany_tok, idempotency_key=k_pany)
    pany_before = _query_rc("category.save", k_pany, pany_tok)
    pany_revoke = client.command("role.binding", {"userId": pany_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": r_pcat_id, "enabled": False}, admin_tok)
    pany_after = _query_rc("category.save", k_pany, pany_tok)
    pany_ok = b_pcat.status == 200 and pany_exec.status == 200 and _is_rc_status(pany_before, "COMMITTED") and pany_revoke.status == 200 and pany_after.status == 403
    results.append(_rec("SCENARIO:RECEIPT_COMMITTED_PLATFORM_ANY", "GET_COMMAND_RECEIPTS", "revoked_role_replay", "temp_pany_user", "GET", "/api/command-receipts?command=category.save", False, pany_ok, pany_after.status, pany_after.error_code, f"PLATFORM_ANY: exec={pany_exec.status}, before={pany_before.status}, revoke={pany_revoke.status}, after={pany_after.status}({pany_after.error_code})"))

    # 12. 跨买家 quoteId 归属隔离（防泄漏 ACTIVE / CLAIMED）
    q_active_resp = client.command("checkout.preview", {"selections": [{"listingId": fx.ids["offer_editable_id"], "quantity": 2, "quotationId": ""}], "delivery": fx.meta["delivery_a"]}, buyer_a.token)
    q_active_id = q_active_resp.data.get("id", "") if isinstance(q_active_resp.data, dict) else ""
    q_claimed_id = fx.ids["quote_for_place_id"]
    qa_active = client.request("GET", f"/api/command-receipts?command=order.place&key=nonexistent-qa-{uuid.uuid4().hex[:8]}&quoteId={q_active_id}", token=buyer_a.token)
    qa_claimed = client.request("GET", f"/api/command-receipts?command=order.place&key=nonexistent-qc-{uuid.uuid4().hex[:8]}&quoteId={q_claimed_id}", token=buyer_a.token)
    qb_active = client.request("GET", f"/api/command-receipts?command=order.place&key=nonexistent-qb1-{uuid.uuid4().hex[:8]}&quoteId={q_active_id}", token=buyer_b_tok)
    qb_claimed = client.request("GET", f"/api/command-receipts?command=order.place&key=nonexistent-qb2-{uuid.uuid4().hex[:8]}&quoteId={q_claimed_id}", token=buyer_b_tok)
    st_a_act = qa_active.data.get("quoteStatus") if isinstance(qa_active.data, dict) else None
    st_a_clm = qa_claimed.data.get("quoteStatus") if isinstance(qa_claimed.data, dict) else None
    st_b_act = qb_active.data.get("quoteStatus") if isinstance(qb_active.data, dict) else None
    st_b_clm = qb_claimed.data.get("quoteStatus") if isinstance(qb_claimed.data, dict) else None
    quote_iso_ok = q_active_resp.status == 200 and qa_active.status == 200 and st_a_act == "ACTIVE" and qa_claimed.status == 200 and st_a_clm == "CLAIMED" and qb_active.status == 200 and st_b_act == "UNKNOWN" and qb_claimed.status == 200 and st_b_clm == "UNKNOWN"
    results.append(_rec("SCENARIO:RECEIPT_QUOTE_ID_CROSS_BUYER_ISOLATION", "GET_COMMAND_RECEIPTS", "cross_buyer", "buyer_b", "GET", "/api/command-receipts?command=order.place&quoteId=...", True, quote_iso_ok, qb_active.status, "" if quote_iso_ok else "QUOTE_STATUS_LEAK", f"buyer_a(active={st_a_act}, claimed={st_a_clm}), buyer_b探测他人quoteId(active->{st_b_act}, claimed->{st_b_clm})"))

    return results


def _scenario_confused_deputy_and_revocations(fx: AccessFixtures) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    client = fx.client
    mx = fx.ids["merchant_x_id"]
    my = fx.ids["merchant_y_id"]
    sup_x = fx.ids["supplier_x_id"]
    sup_b = fx.ids["supplier_b_id"]
    buyer_a = fx.principals["buyer_a"]
    buyer_b_tok = fx.token("buyer_b")
    seller_x = fx.principals["merchant_x_owner"]
    seller_y_tok = fx.token("merchant_y_owner")

    # 1. 跨对象二级归属与特权账号保护（含 PLATFORM_USER_STATUS 禁止禁用其他管理员 ADMIN_CANNOT_BE_CHANGED_HERE）
    cross_quote_resp = client.command("checkout.preview", {"selections": [{"listingId": fx.ids["published_clearance_id"], "quantity": 1, "quotationId": fx.ids["quote_issued_id"]}], "delivery": fx.meta["delivery_a"]}, buyer_b_tok)
    owner_prot_resp = client.command("merchant.member", {"merchantId": mx, "userId": seller_x.user_id, "roles": []}, seller_x.token)
    admin_tok_cd = fx.token("platform_admin")
    admin_prot_resp = client.command("platform.roles", {"userId": fx.principals["platform_admin"].user_id, "roles": ["FINANCE"]}, admin_tok_cd)
    pr_q = client.query("roles", admin_tok_cd, scope="platform")
    pr_items = pr_q.data.get("items", []) if pr_q.status == 200 and isinstance(pr_q.data, dict) else []
    adm_rid = next((r["id"] for r in pr_items if r.get("code") == "ADMIN" and r.get("scopeType") == "PLATFORM"), "")
    adm2_uid, _ = _register_temp(client, "p0_other_adm")
    other_adm_dis_resp = _EMPTY
    try:
        if adm_rid and adm2_uid:
            b_adm2 = client.command("role.binding", {"userId": adm2_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": adm_rid, "enabled": True}, admin_tok_cd)
            if b_adm2.status == 200:
                other_adm_dis_resp = client.command("platform.userStatus", {"userId": adm2_uid, "enabled": False, "reason": "禁止禁用其他管理员账号"}, admin_tok_cd)
    finally:
        if adm_rid and adm2_uid:
            client.command("role.binding", {"userId": adm2_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": adm_rid, "enabled": False}, admin_tok_cd)
    priv_ok = (
        cross_quote_resp.status == 422 and cross_quote_resp.error_code == "QUOTE_NOT_OWNED"
        and owner_prot_resp.status == 422 and owner_prot_resp.error_code == "CANNOT_CHANGE_MERCHANT_OWNER"
        and admin_prot_resp.status == 422 and admin_prot_resp.error_code == "ADMIN_CANNOT_BE_CHANGED_HERE"
        and other_adm_dis_resp.status == 422 and other_adm_dis_resp.error_code == "ADMIN_CANNOT_BE_CHANGED_HERE"
    )
    results.append(_rec("SCENARIO:CROSS_OBJECT_AND_PRIVILEGED_GUARDS", "CHECKOUT_PREVIEW,MERCHANT_MEMBER,PLATFORM_ROLES,PLATFORM_USER_STATUS", "cross_buyer", "buyer_b,merchant_x_owner,platform_admin", "POST", "/api/commands/{checkout.preview,merchant.member,platform.roles,platform.userStatus}", False, priv_ok, cross_quote_resp.status if priv_ok else other_adm_dis_resp.status, cross_quote_resp.error_code, f"跨买家quotation={cross_quote_resp.status}({cross_quote_resp.error_code}), 改商家店主={owner_prot_resp.status}({owner_prot_resp.error_code}), 改平台ADMIN={admin_prot_resp.status}({admin_prot_resp.error_code}), 禁他管理员={other_adm_dis_resp.status}({other_adm_dis_resp.error_code})"))

    # 2. 跨参数混淆代理人二级归属隔离
    cd_mixed_resp = client.command("wholesale.create", {"merchantId": my, "spuId": f"spu-p0-cdmx-{uuid.uuid4().hex[:6]}", "skuCode": f"SKU-P0-CDMX-{uuid.uuid4().hex[:6]}", "title": "阶段0跨商家混批策略测试", "category": "HARDWARE", "unit": "件", "minOrderQty": 1, "purchaseStep": 1, "tiers": [{"threshold": 1, "unitPriceCents": 500}], "mixedGroupId": fx.ids["mixed_x_id"], "deliveryMethods": ["SHIP"], "deliveryFeeCents": 100, "description": "混淆代理人混批策略归属验证", "images": [fx.ids["my_prod_img"]], "stock": 10}, seller_y_tok)
    cd_wh_sup_resp = client.command("wholesale.create", {"merchantId": my, "spuId": f"spu-p0-cdsup-{uuid.uuid4().hex[:6]}", "skuCode": f"SKU-P0-CDSUP-{uuid.uuid4().hex[:6]}", "title": "阶段0跨商家批发代发供应商测试", "category": "HARDWARE", "unit": "件", "minOrderQty": 1, "purchaseStep": 1, "tiers": [{"threshold": 1, "unitPriceCents": 500}], "mixedGroupId": "", "deliveryMethods": ["SHIP"], "deliveryFeeCents": 100, "description": "混淆代理人代发供应商归属验证", "images": [fx.ids["my_prod_img"]], "stock": 10, "fulfillmentMode": "SUPPLIER_DROPSHIP", "supplierId": sup_x, "supplierSkuCode": "SUP-X-CROSS-WH", "supplierCostCents": 200}, seller_y_tok)
    cd_clr_sup_resp = client.command("clearance.create", {"merchantId": my, "title": "阶段0跨商家清仓代发供应商测试", "category": "HARDWARE", "saleMode": "PIECE", "assets": [{"assetRef": f"P0-CDCLR-{uuid.uuid4().hex[:6]}", "name": "工具套组", "quantity": 2, "unit": "套"}], "priceCents": 3600, "negotiable": False, "disclosure": {"condition": "USED_EQUIPMENT", "defects": "无瑕疵", "manufactureYear": 2024, "publicLocation": "义乌", "images": [fx.ids["my_prod_img"]], "handoverTerms": "快递直发", "afterSalesTerms": "仅测试", "policyVersion": "p0-1"}, "deliveryMethods": ["SHIP"], "deliveryFeeCents": 100, "expiresAt": (datetime.now(timezone.utc) + timedelta(hours=72)).isoformat().replace("+00:00", "Z"), "fulfillmentMode": "SUPPLIER_DROPSHIP", "supplierId": sup_x, "supplierSkuCode": "SUP-X-CROSS-CLR", "supplierCostCents": 1000}, seller_y_tok)
    cd_pickup_resp = client.request("POST", "/api/pickup-code/lookup", body={"merchantId": my, "code": fx.ids["ship_pickup_seeded_code"]}, token=seller_y_tok)
    cd_cross_pp_checkout = client.command("checkout.preview", {"selections": [{"listingId": fx.ids["offer_editable_id"], "quantity": 2, "quotationId": ""}], "delivery": fx.meta["pickup_delivery_a"], "pickupPointId": fx.ids["pickup_point_y_id"]}, buyer_a.token)
    sup_disable_resp = client.command("supplier.setState", {"supplierId": sup_x, "state": "DISABLED", "reason": "阶段0停用供应商校验"}, seller_x.token)
    try:
        cd_sup_disabled_checkout = client.command("checkout.preview", {"selections": [{"listingId": fx.ids["offer_drop_a_id"], "quantity": 1, "quotationId": ""}], "delivery": fx.meta["delivery_a"]}, buyer_a.token)
    finally:
        sup_restore_resp = client.command("supplier.setState", {"supplierId": sup_x, "state": "ACTIVE", "reason": "恢复供应商"}, seller_x.token)
    cd_ok = (
        cd_mixed_resp.status == 422 and cd_mixed_resp.error_code == "MIXED_GROUP_MISMATCH"
        and cd_wh_sup_resp.status == 422 and cd_wh_sup_resp.error_code == "SUPPLIER_MERCHANT_MISMATCH"
        and cd_clr_sup_resp.status == 422 and cd_clr_sup_resp.error_code == "SUPPLIER_MERCHANT_MISMATCH"
        and cd_pickup_resp.status == 422 and cd_pickup_resp.error_code == "INVALID_PICKUP_CODE"
        and not find_leaked_markers(cd_pickup_resp, fx.victim_markers)
        and cd_cross_pp_checkout.status == 422 and cd_cross_pp_checkout.error_code == "PICKUP_POINT_MERCHANT_MISMATCH"
        and sup_disable_resp.status == 200 and sup_restore_resp.status == 200
        and cd_sup_disabled_checkout.status == 403 and cd_sup_disabled_checkout.error_code == "SUPPLIER_DISABLED"
    )
    results.append(_rec("SCENARIO:CONFUSED_DEPUTY_SECONDARY_OWNERSHIP", "WHOLESALE_CREATE,CLEARANCE_CREATE,CHECKOUT_PREVIEW,POST_PICKUP_CODE_LOOKUP", "cross_merchant", "merchant_y_owner,buyer_a", "POST", "/api/commands/{wholesale.create,clearance.create,checkout.preview},/api/pickup-code/lookup", False, cd_ok, cd_mixed_resp.status if cd_ok else 500, "" if cd_ok else "CONFUSED_DEPUTY_BYPASS", f"跨商家mixedGroupId={cd_mixed_resp.status}({cd_mixed_resp.error_code}), 批发supplierId={cd_wh_sup_resp.status}({cd_wh_sup_resp.error_code}), 清仓supplierId={cd_clr_sup_resp.status}({cd_clr_sup_resp.error_code}), 跨商家pickupPointId={cd_cross_pp_checkout.status}({cd_cross_pp_checkout.error_code}), 停用代发={cd_sup_disabled_checkout.status}({cd_sup_disabled_checkout.error_code}), 跨商家提货码={cd_pickup_resp.status}({cd_pickup_resp.error_code})"))

    # 3. 平台审核员 listings 场景行级过滤（含清仓/批发单场景 + PLATFORM_CATALOG_MANAGE 豁免全场景可见）
    list_plat_all = client.query("listings", fx.token("platform_reviewer"), scope="platform")
    all_scenes = {r.get("scene") for r in (list_plat_all.data.get("items", []) if list_plat_all.status == 200 and isinstance(list_plat_all.data, dict) else [])}
    list_plat_cat = client.query("listings", fx.token("platform_catalog_only"), scope="platform")
    cat_items = list_plat_cat.data.get("items", []) if list_plat_cat.status == 200 and isinstance(list_plat_cat.data, dict) else []
    cat_scenes = {r.get("scene") for r in cat_items}
    list_plat_clr = client.query("listings", fx.token("platform_clearance_only"), scope="platform")
    clr_items = list_plat_clr.data.get("items", []) if list_plat_clr.status == 200 and isinstance(list_plat_clr.data, dict) else []
    clr_scenes = {r.get("scene") for r in clr_items}
    list_plat_wh = client.query("listings", fx.token("platform_wholesale_only"), scope="platform")
    wh_items = list_plat_wh.data.get("items", []) if list_plat_wh.status == 200 and isinstance(list_plat_wh.data, dict) else []
    wh_scenes = {r.get("scene") for r in wh_items}
    scene_filter_ok = (
        list_plat_all.status == 200 and {"CLEARANCE", "WHOLESALE"}.issubset(all_scenes)
        and list_plat_cat.status == 200 and len(cat_items) > 0 and {"CLEARANCE", "WHOLESALE"}.issubset(cat_scenes)
        and list_plat_clr.status == 200 and len(clr_items) > 0 and clr_scenes == {"CLEARANCE"}
        and list_plat_wh.status == 200 and len(wh_items) > 0 and wh_scenes == {"WHOLESALE"}
    )
    results.append(_rec("SCENARIO:PLATFORM_REVIEWER_LISTINGS_SCENE_FILTER", "listings", "row_isolation", "platform_catalog_only,platform_clearance_only,platform_wholesale_only", "GET", "/api/query?view=listings&scope=platform", True, scene_filter_ok, list_plat_clr.status if scene_filter_ok else 500, "" if scene_filter_ok else "SCENE_FILTER_LEAK", f"全量={sorted(s for s in all_scenes if s)}, 目录员({len(cat_items)})={sorted(s for s in cat_scenes if s)}, 清仓员({len(clr_items)})={sorted(s for s in clr_scenes if s)}, 批发员({len(wh_items)})={sorted(s for s in wh_scenes if s)}"))

    # 4. 会话登出与自助注销后存量会话即时失效
    _, lo_tok = _register_temp(client, "p0_logout")
    lo_me_before = client.request("GET", "/api/me", token=lo_tok) if lo_tok else _EMPTY
    lo_logout = client.request("POST", "/api/auth/logout", {}, token=lo_tok) if lo_tok else _EMPTY
    lo_me_after = client.request("GET", "/api/me", token=lo_tok) if lo_tok else _EMPTY
    del_me_after = client.request("GET", "/api/me", token=fx.token("deletable_buyer"))
    sess_ok = bool(lo_tok) and lo_me_before.status == 200 and lo_logout.status == 200 and lo_me_after.status == 401 and lo_me_after.error_code == "UNAUTHORIZED" and del_me_after.status == 401 and del_me_after.error_code == "UNAUTHORIZED"
    results.append(_rec("SCENARIO:SESSION_LOGOUT_AND_DELETE_REVOCATION", "GET_ME,IDENTITY_DELETE_ACCOUNT", "revoked_session", "deletable_buyer,temp_logout_user", "GET", "/api/auth/logout,/api/me", False, sess_ok, lo_me_after.status if sess_ok else 500, "UNAUTHORIZED" if sess_ok else "SESSION_REVOCATION_BYPASS", f"登出前me={lo_me_before.status}, logout={lo_logout.status}, 登出后me={lo_me_after.status}({lo_me_after.error_code}), 注销后me={del_me_after.status}({del_me_after.error_code})"))

    # 5. 停用自定义角色即时失效
    dr_uid, dr_tok = _register_temp(client, "p0_disrole")
    dr_code = f"P0_DISROLE_{uuid.uuid4().hex[:6].upper()}"
    dr_role = client.command("role.create", {"scopeType": "MERCHANT", "scopeId": mx, "code": dr_code, "name": "阶段0可停用自定义角色", "permissions": ["merchant.order.read"]}, seller_x.token)
    dr_role_id = dr_role.data.get("id", "") if dr_role.status == 200 and isinstance(dr_role.data, dict) else ""
    dr_bind = client.command("role.binding", {"userId": dr_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": dr_role_id, "enabled": True}, seller_x.token)
    dr_me_before = client.request("GET", "/api/me", token=dr_tok)
    dr_q_before = client.query("orders", dr_tok, scope="merchant", merchant_id=mx)
    dr_disable = client.command("role.update", {"roleId": dr_role_id, "name": "阶段0已停用自定义角色", "permissions": ["merchant.order.read"], "enabled": False}, seller_x.token)
    dr_q_after = client.query("orders", dr_tok, scope="merchant", merchant_id=mx)
    dr_me_after = client.request("GET", "/api/me", token=dr_tok)
    ms_before = next((m for m in (dr_me_before.data.get("merchants") or []) if isinstance(m, dict) and m.get("id") == mx), {}) if dr_me_before.status == 200 and isinstance(dr_me_before.data, dict) else {}
    ms_after = next((m for m in (dr_me_after.data.get("merchants") or []) if isinstance(m, dict) and m.get("id") == mx), {}) if dr_me_after.status == 200 and isinstance(dr_me_after.data, dict) else {}
    dr_ok = bool(dr_uid) and dr_role.status == 200 and dr_bind.status == 200 and dr_me_before.status == 200 and dr_code in (ms_before.get("roles") or []) and "merchant.order.read" in (ms_before.get("permissions") or []) and dr_q_before.status == 200 and dr_disable.status == 200 and dr_q_after.status == 403 and dr_q_after.error_code == "FORBIDDEN" and dr_me_after.status == 200 and dr_code not in (ms_after.get("roles") or []) and "merchant.order.read" not in (ms_after.get("permissions") or [])
    results.append(_rec("SCENARIO:CUSTOM_ROLE_DISABLED_REVOCATION", "ROLE_UPDATE", "revoked_role_replay", "temp_custom_role_user", "POST", "/api/commands/role.update,/api/query,/api/me", False, dr_ok, dr_q_after.status if dr_ok else 500, "FORBIDDEN" if dr_ok else "DISABLED_ROLE_BYPASS", f"停用前query={dr_q_before.status}, 停用={dr_disable.status}, 停用后query={dr_q_after.status}({dr_q_after.error_code}), me.roles={ms_after.get('roles', [])}"))

    # 6. 停用供应商全路径吊销
    sup_a_tok = fx.token("supplier_member")
    sup_x_rot1 = client.request("POST", f"/api/suppliers/{sup_x}/api-key", {}, token=seller_x.token)
    sup_x_key_1 = sup_x_rot1.data.get("apiKey", "") if sup_x_rot1.status == 200 and isinstance(sup_x_rot1.data, dict) else ""
    sup_dis = client.command("supplier.setState", {"supplierId": sup_x, "state": "DISABLED", "reason": "阶段0停用供应商全路径吊销验证"}, seller_x.token)
    try:
        dis_ship = client.command("dispatch.ship", {"dispatchId": fx.ids["dispatch_a_waybill_id"], "quantities": {fx.ids["dispatch_a_waybill_line_id"]: 1}, "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-DIS-{uuid.uuid4().hex[:6]}"}, sup_a_tok)
        dis_wb = client.request("POST", "/api/waybills/issue", body={"supplierId": sup_x, "dispatchId": fx.ids["dispatch_a_waybill_id"], "carrierCode": "SF"}, token=sup_a_tok, idempotency_key=uuid.uuid4().hex)
        dis_corr = client.command("shipment.correctTracking", {"shipmentId": fx.ids["ship_drop_a_id"], "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-DISFIX-{uuid.uuid4().hex[:6]}", "reason": "停用态改单号应拦截"}, sup_a_tok)
        dis_q_explicit = client.query("dispatches", sup_a_tok, scope="supplier", supplier_id=sup_x)
        dis_q_disp_no_id = client.query("dispatches", sup_a_tok, scope="supplier")
        dis_q_ship_no_id = client.query("shipments", sup_a_tok, scope="supplier")
        dis_res_disp = client.request("GET", f"/api/resources/dispatches/{fx.ids['dispatch_a_id']}", token=sup_a_tok)
        dis_tracking = client.request("GET", f"/api/shipments/{fx.ids['ship_drop_a_id']}/tracking", token=sup_a_tok)
        dis_me = client.request("GET", "/api/me", token=sup_a_tok)
        dis_api_ship = client.request("POST", "/api/supplier-api/shipments", body={"dispatchId": fx.ids["dispatch_a_waybill_id"], "externalShipmentNo": f"ERP-DIS-{uuid.uuid4().hex[:8]}", "quantities": {fx.ids["dispatch_a_waybill_line_id"]: 1}, "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-APIDIS-{uuid.uuid4().hex[:6]}"}, headers={"X-Supplier-Id": sup_x, "X-Supplier-Key": sup_x_key_1})
    finally:
        sup_res = client.command("supplier.setState", {"supplierId": sup_x, "state": "ACTIVE", "reason": "恢复供应商启用态"}, seller_x.token)
    dis_me_sup_ids = {s.get("id") for s in (dis_me.data.get("suppliers") or []) if isinstance(s, dict)} if dis_me.status == 200 and isinstance(dis_me.data, dict) else {"ERR"}
    sup_dis_ok = (
        sup_x_rot1.status == 200 and bool(sup_x_key_1) and sup_dis.status == 200 and sup_res.status == 200
        and dis_ship.status == 403 and dis_ship.error_code == "SUPPLIER_DISABLED"
        and dis_wb.status == 403 and dis_wb.error_code == "SUPPLIER_DISABLED"
        and dis_corr.status == 403 and dis_corr.error_code == "FORBIDDEN"
        and dis_q_explicit.status == 403 and dis_q_explicit.error_code == "SUPPLIER_DISABLED"
        and dis_q_disp_no_id.status == 403 and dis_q_disp_no_id.error_code == "FORBIDDEN"
        and dis_q_ship_no_id.status == 403 and dis_q_ship_no_id.error_code == "FORBIDDEN"
        and dis_res_disp.status == 404 and dis_res_disp.error_code == "NOT_FOUND"
        and dis_tracking.status == 404 and dis_tracking.error_code == "NOT_FOUND"
        and dis_me.status == 200 and sup_x not in dis_me_sup_ids
        and dis_api_ship.status == 403 and dis_api_ship.error_code == "SUPPLIER_DISABLED"
    )
    results.append(_rec("SCENARIO:DISABLED_SUPPLIER_REVOCATION", "SUPPLIER_SET_STATE,DISPATCH_SHIP,ISSUE_WAYBILL,SHIPMENT_CORRECT_TRACKING,SUPPLIER_API_SHIP", "disabled_supplier", "supplier_member,supplier_api", "POST", "/api/commands/supplier.setState,/api/supplier-api/shipments,/api/query,/api/resources/dispatches", False, sup_dis_ok, dis_api_ship.status if sup_dis_ok else 500, "SUPPLIER_DISABLED" if sup_dis_ok else "DISABLED_SUPPLIER_BYPASS", f"ship={dis_ship.status}({dis_ship.error_code}), wb={dis_wb.status}, corr={dis_corr.status}, qExp={dis_q_explicit.status}, qNoId=({dis_q_disp_no_id.status},{dis_q_ship_no_id.status}), res={dis_res_disp.status}, trk={dis_tracking.status}, apiShip={dis_api_ship.status}"))

    # 7. 供应商 API Key 轮换与吊销即时失效
    sup_x_rot2 = client.request("POST", f"/api/suppliers/{sup_x}/api-key", {}, token=seller_x.token)
    sup_x_key_2 = sup_x_rot2.data.get("apiKey", "") if sup_x_rot2.status == 200 and isinstance(sup_x_rot2.data, dict) else ""
    replay_rotated_key = client.request("POST", "/api/supplier-api/shipments", body={"dispatchId": fx.ids["dispatch_a_waybill_id"], "externalShipmentNo": f"ERP-ROTOLD-{uuid.uuid4().hex[:8]}", "quantities": {fx.ids["dispatch_a_waybill_line_id"]: 1}, "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-ROTOLD-{uuid.uuid4().hex[:6]}"}, headers={"X-Supplier-Id": sup_x, "X-Supplier-Key": sup_x_key_1})
    sup_x_revoke = client.command("supplier.revokeApiKey", {"supplierId": sup_x}, seller_x.token)
    replay_revoked_key = client.request("POST", "/api/supplier-api/shipments", body={"dispatchId": fx.ids["dispatch_a_waybill_id"], "externalShipmentNo": f"ERP-REVOKED-{uuid.uuid4().hex[:8]}", "quantities": {fx.ids["dispatch_a_waybill_line_id"]: 1}, "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-REVOKED-{uuid.uuid4().hex[:6]}"}, headers={"X-Supplier-Id": sup_x, "X-Supplier-Key": sup_x_key_2})
    key_rev_ok = sup_x_rot2.status == 200 and bool(sup_x_key_2) and sup_x_key_2 != sup_x_key_1 and replay_rotated_key.status == 401 and replay_rotated_key.error_code == "UNAUTHORIZED" and sup_x_revoke.status == 200 and replay_revoked_key.status == 401 and replay_revoked_key.error_code == "UNAUTHORIZED"
    results.append(_rec("SCENARIO:SUPPLIER_API_KEY_ROTATE_AND_REVOKE", "SUPPLIER_ROTATE_API_KEY,SUPPLIER_REVOKE_API_KEY,SUPPLIER_API_SHIP", "revoked_api_key", "supplier_api", "POST", "/api/supplier-api/shipments", False, key_rev_ok, replay_revoked_key.status if key_rev_ok else 500, "UNAUTHORIZED" if key_rev_ok else "API_KEY_REVOCATION_BYPASS", f"轮换2={sup_x_rot2.status}, 旧Key重放={replay_rotated_key.status}({replay_rotated_key.error_code}), 吊销={sup_x_revoke.status}, 吊销后重放={replay_revoked_key.status}({replay_revoked_key.error_code})"))

    # 8. 代发对账报表（JSON & CSV）跨商家行级隔离
    recon_mx_json = client.request("GET", f"/api/reports/supplier-reconciliation?merchantId={mx}", token=seller_x.token)
    recon_mx_csv = client.request("GET", f"/api/reports/supplier-reconciliation?merchantId={mx}&format=csv", token=seller_x.token)
    recon_my_json = client.request("GET", f"/api/reports/supplier-reconciliation?merchantId={my}", token=seller_y_tok)
    recon_my_csv = client.request("GET", f"/api/reports/supplier-reconciliation?merchantId={my}&format=csv", token=seller_y_tok)
    recon_my_supx_json = client.request("GET", f"/api/reports/supplier-reconciliation?merchantId={my}&supplierId={sup_x}", token=seller_y_tok)
    recon_my_supx_csv = client.request("GET", f"/api/reports/supplier-reconciliation?merchantId={my}&supplierId={sup_x}&format=csv", token=seller_y_tok)
    mx_rows = recon_mx_json.data.get("rows", []) if recon_mx_json.status == 200 and isinstance(recon_mx_json.data, dict) else []
    my_rows = recon_my_json.data.get("rows", []) if recon_my_json.status == 200 and isinstance(recon_my_json.data, dict) else []
    my_supx_rows = recon_my_supx_json.data.get("rows", []) if recon_my_supx_json.status == 200 and isinstance(recon_my_supx_json.data, dict) else []
    victim_dispatch_ids = {str(r.get("dispatchId", "")) for r in mx_rows if r.get("dispatchId")}
    mx_csv_lines = [ln for ln in recon_mx_csv.body_text.splitlines() if ln.strip()]
    my_csv_lines = [ln for ln in recon_my_csv.body_text.splitlines() if ln.strip()]
    my_supx_csv_lines = [ln for ln in recon_my_supx_csv.body_text.splitlines() if ln.strip()]
    my_json_leaks = [r.get("dispatchId") for r in my_rows if r.get("merchantId") != my or r.get("supplierId") in (sup_x, sup_b) or r.get("dispatchId") in victim_dispatch_ids]
    my_csv_leaks = [tok for tok in (mx, sup_x, sup_b, *sorted(victim_dispatch_ids)) if tok and tok in recon_my_csv.body_text] + find_leaked_markers(recon_my_csv, fx.victim_markers)
    my_supx_csv_leaks = [tok for tok in (mx, sup_x, sup_b, *sorted(victim_dispatch_ids)) if tok and tok in recon_my_supx_csv.body_text] + find_leaked_markers(recon_my_supx_csv, fx.victim_markers)
    recon_iso_ok = (
        recon_mx_json.status == 200 and len(mx_rows) > 0 and all(r.get("merchantId") == mx for r in mx_rows)
        and recon_mx_csv.status == 200 and len(mx_csv_lines) >= 2
        and recon_my_json.status == 200 and not my_json_leaks and not find_leaked_markers(recon_my_json, fx.victim_markers)
        and recon_my_csv.status == 200 and not my_csv_leaks
        and recon_my_supx_json.status == 200 and len(my_supx_rows) == 0
        and recon_my_supx_csv.status == 200 and len(my_supx_csv_lines) <= 1 and not my_supx_csv_leaks
    )
    results.append(_rec("SCENARIO:SUPPLIER_RECONCILIATION_ROW_ISOLATION", "GET_SUPPLIER_RECONCILIATION", "row_isolation", "merchant_y_owner", "GET", "/api/reports/supplier-reconciliation", True, recon_iso_ok, recon_my_json.status if recon_iso_ok else 500, "" if recon_iso_ok else "RECONCILIATION_ROW_LEAK", f"mx(json={len(mx_rows)},csv={len(mx_csv_lines)}), my(json={len(my_rows)},leaks={my_json_leaks},csv={len(my_csv_lines)},leaks={my_csv_leaks}), my+sup_x(json={len(my_supx_rows)},csv={len(my_supx_csv_lines)})"))

    return results


def run_special_security_scenarios(fx: AccessFixtures, matrix: dict[str, Any]) -> list[dict[str, Any]]:
    """按严格顺序执行全量专项安全不变式场景（行级隔离先于新增临时记录场景执行）。"""
    results: list[dict[str, Any]] = []
    results.extend(_scenario_revoked_role_replay(fx))
    results.extend(_scenario_dashboard_trimming(fx))
    results.extend(_scenario_list_row_isolation(fx, matrix))
    results.extend(_scenario_masking_and_disclosure(fx))
    results.extend(_scenario_receipt_committed_authority_all_modes(fx))
    results.extend(_scenario_confused_deputy_and_revocations(fx))
    return results
