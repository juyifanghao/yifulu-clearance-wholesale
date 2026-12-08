#!/usr/bin/env python3
"""83 条 CommandId 的黑盒请求模板与资源上下文绑定（仅提供载荷与资源上下文，不硬编码允许/拒绝结论）。

每条命令返回 1 个或多个 CommandScenario（覆盖多分支与双人复核冲突场景），
其“允许/拒绝”预期与对抗模式标签全部交由 policy_engine.py 读取 spec/access/matrix.yaml 实时推导。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any
import uuid

from fixtures import AccessFixtures, PDF_B64, PNG_B64
from policy_engine import ResourceContext


@dataclass
class CommandScenario:
    suffix: str
    payload: dict[str, Any]
    ctx: ResourceContext
    candidates: list[str]
    headers: dict[str, str] = field(default_factory=dict)
    force_deny_pattern: str = ""
    allowed_deny_statuses: tuple[int, ...] = ()
    expected_error_code: str = ""
    skip_reason: str = ""
    note: str = ""


def _future_iso(hours: int = 72) -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def _past_iso(minutes: int = 1) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")


def scenarios_for_command(cid: str, fx: AccessFixtures) -> list[CommandScenario]:
    """为指定 CommandId 返回 1..N 个纯请求模板与候选主体池（期望结论一律由 matrix.yaml 推导）。"""
    ids = fx.ids
    meta = fx.meta
    p = fx.principals
    mx = ids["merchant_x_id"]
    my = ids["merchant_y_id"]
    ba_uid = p["buyer_a"].user_id
    sx_uid = p["merchant_x_owner"].user_id
    fin_uid = p["platform_finance"].user_id
    sup_uid = p["platform_support"].user_id
    del_a = meta["delivery_a"]

    def ctx_buyer(owner: str = ba_uid, mid: str = mx, **kw: Any) -> ResourceContext:
        return ResourceContext(owner_user_id=owner, merchant_id=mid, **kw)

    def ctx_mer(mid: str = mx, **kw: Any) -> ResourceContext:
        return ResourceContext(merchant_id=mid, **kw)

    # 83 条命令模板映射（仅声明“发什么请求 + 目标资源上下文 + 候选主体池”）
    specs: dict[str, list[CommandScenario]] = {
        "AFTERSALES_OPEN": [
            CommandScenario(
                "cross_owner_evidence",
                {"orderId": ids["ord_as_open_id"], "type": "REFUND_ONLY", "quantities": {ids["ord_as_open_line_id"]: 1}, "includeFreight": False, "reason": "引用他人售后凭证应404", "evidenceIds": [ids["buyer_b_as_ev"]]},
                ResourceContext(owner_user_id=p["buyer_b"].user_id, merchant_id=mx),
                ["buyer_a"],
            ),
            CommandScenario(
                "main",
                {"orderId": ids["ord_as_open_id"], "type": "REFUND_ONLY", "quantities": {ids["ord_as_open_line_id"]: 1}, "includeFreight": False, "reason": "正向售后鉴权测试", "evidenceIds": [ids["buyer_a_as_ev"]]},
                ctx_buyer(),
                ["anonymous", "buyer_b", "merchant_y_owner", "disabled_user", "buyer_a"],
            ),
        ],
        "AFTERSALES_REVIEW": [
            # 分支 1：商家审核（4 大非店主岗位 + 售后只读岗对照 + 店主自购自审 SELF_APPROVAL_FORBIDDEN 对抗）
            CommandScenario(
                "merchant",
                {"afterSalesId": ids["as_applied_review_id"], "approve": True, "reason": "商家售后审核岗同意"},
                ctx_buyer(branch="merchant_review"),
                ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_staff_mgr", "merchant_x_aftersales_read_only", "merchant_y_owner", "merchant_x_as_review_only"],
            ),
            CommandScenario(
                "merchant_self_approval",
                {"afterSalesId": ids["as_mx_self_id"], "approve": True, "reason": "店主自审应被拒"},
                ResourceContext(owner_user_id=sx_uid, merchant_id=mx, branch="merchant_review"),
                ["merchant_x_owner"],
            ),
            # 分支 2：平台争议仲裁（含平台订单只读岗对照 + 双角色内部人 merchant_member 与客服自购 owner 双维度 SELF_ARBITRATION_FORBIDDEN）
            CommandScenario(
                "platform_dispute",
                {"afterSalesId": ids["as_disputed_id"], "approve": True, "reason": "平台仲裁通过"},
                ctx_buyer(branch="platform_arbitration"),
                ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_order_read_only", "dual_role_insider", "platform_aftersales_decide_only"],
            ),
            CommandScenario(
                "platform_dispute_self_owner",
                {"afterSalesId": ids["as_sup_self_disputed_id"], "approve": True, "reason": "客服自购自仲应拦截"},
                ResourceContext(owner_user_id=sup_uid, merchant_id=mx, branch="platform_arbitration"),
                ["platform_support"],
            ),
        ],
        "AFTERSALES_DISPUTE": [
            CommandScenario("main", {"afterSalesId": ids["as_rejected_id"], "reason": "申请平台争议仲裁"}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "AFTERSALES_WITHDRAW": [
            CommandScenario("main", {"afterSalesId": ids["as_applied_withdraw_id"]}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "AFTERSALES_RETURN": [
            CommandScenario("main", {"afterSalesId": ids["as_ret_req_id"], "carrier": "圆通", "trackingNo": "YTO-P0-001"}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "AFTERSALES_INSPECT": [
            CommandScenario("main", {"afterSalesId": ids["as_ret_transit_id"], "approved": True, "note": "验货无误"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_staff_mgr", "merchant_x_aftersales_read_only", "merchant_y_owner", "merchant_x_as_review_only"]),
            CommandScenario("self_approval", {"afterSalesId": ids["as_ret_mx_self_id"], "approved": True, "note": "店主自验应拦截"}, ResourceContext(owner_user_id=sx_uid, merchant_id=mx), ["merchant_x_owner"]),
        ],
        "AFTERSALES_ATTRIBUTE_REFUND_SOURCE": [
            CommandScenario(
                "main",
                {"afterSalesId": ids["as_applied_review_id"], "lineId": ids["ord_as_open_line_id"], "source": "UNSHIPPED", "quantity": 1, "reason": "历史退款归属鉴权探测", "evidenceId": ids["buyer_a_as_ev"]},
                ctx_buyer(),
                ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_order_read_only", "dual_role_insider", "platform_aftersales_decide_only"],
            ),
            CommandScenario(
                "self_owner",
                {"afterSalesId": ids["as_sup_self_disputed_id"], "lineId": ids["ord_sup_self_line_id"], "source": "UNSHIPPED", "quantity": 1, "reason": "客服自购历史归属自仲应拦截", "evidenceId": ids["sup_as_ev"]},
                ResourceContext(owner_user_id=sup_uid, merchant_id=mx),
                ["platform_support"],
            ),
        ],
        "REFUND_REQUEST": [
            CommandScenario("merchant", {"afterSalesId": ids["as_for_ref_req_id"]}, ctx_buyer(branch="merchant_request"), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_staff_mgr", "merchant_x_aftersales_read_only", "merchant_x_as_review_only", "merchant_y_owner", "merchant_x_refund_request_only"]),
            CommandScenario("merchant_self_approval", {"afterSalesId": ids["as_mx_self_approved_id"]}, ResourceContext(owner_user_id=sx_uid, merchant_id=mx, branch="merchant_request"), ["merchant_x_owner"]),
            CommandScenario("platform", {"afterSalesId": ids["as_for_plat_ref_req_id"]}, ctx_buyer(branch="platform_request"), ["anonymous", "buyer_a", "platform_reviewer", "platform_recon_only", "dual_fulfillment_insider", "platform_payment_verify_only"]),
            CommandScenario("platform_self_owner", {"afterSalesId": ids["as_fin_self_approved_id"]}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx, branch="platform_request"), ["platform_finance"]),
        ],
        "REFUND_CONFIRM": [
            # 场景 A：常规商家发起退款，含平台对账只读员负向对照与商家成员兼平台财务(dual_role_insider) merchant_member 维度，独立单权支付核验员复核通过
            CommandScenario(
                "main",
                {"refundId": ids["refund_for_confirm_id"], "externalReference": f"P0-REF-OK-{uuid.uuid4().hex[:8]}", "amountCents": meta["refund_confirm_amount"]},
                ctx_buyer(requester_user_id=sx_uid),
                ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"],
            ),
            # 场景 B：requester 维度隔离（platform_finance 发起 -> 本人确认必报 MAKER_CHECKER_REQUIRED -> finance2 通过）
            CommandScenario(
                "maker_checker_same_finance",
                {"refundId": ids["refund_mc_test_id"], "externalReference": f"P0-REF-MC-{uuid.uuid4().hex[:8]}", "amountCents": meta["refund_mc_test_amount"]},
                ctx_buyer(requester_user_id=fin_uid),
                ["platform_finance", "platform_finance_2"],
            ),
            # 场景 C：owner 维度隔离（platform_finance 自购，商家发起退款 -> 财务本人确认必报 MAKER_CHECKER_REQUIRED）
            CommandScenario(
                "maker_checker_self_owner",
                {"refundId": ids["refund_fin_self_test_id"], "externalReference": f"P0-REF-OWN-{uuid.uuid4().hex[:8]}", "amountCents": meta["refund_fin_self_test_amount"]},
                ResourceContext(owner_user_id=fin_uid, merchant_id=mx, requester_user_id=sx_uid),
                ["platform_finance"],
            ),
        ],
        "REFUND_CANCEL": [
            CommandScenario("main", {"refundId": ids["refund_for_cancel_id"], "reason": "阶段0取消退款测试"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            CommandScenario("maker_checker_self_owner", {"refundId": ids["refund_fin_self_test_id"], "reason": "财务自购自取消应拦截"}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx), ["platform_finance"]),
        ],
        "APPOINTMENT_REQUEST": [
            CommandScenario("main", {"lotId": ids["published_clearance_id"], "requestedAt": _future_iso(36), "message": "正向看货预约"}, ResourceContext(), ["anonymous", "disabled_user", "buyer_a"])
        ],
        "APPOINTMENT_REPLY": [
            CommandScenario("main", {"appointmentId": ids["apt_reply_id"], "accept": True, "reply": "欢迎看货"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_quote_read_only", "merchant_x_shop_edit_only", "merchant_x_wholesale_edit_only", "merchant_y_owner", "merchant_x_quote_reply_only"]),
            CommandScenario("clearance_edit", {"appointmentId": ids["apt_reply_clr_id"], "accept": True, "reply": "清仓编辑单权同意看货"}, ctx_buyer(), ["merchant_x_clearance_only"]),
        ],
        "APPOINTMENT_CANCEL": [
            CommandScenario("main", {"appointmentId": ids["apt_cancel_id"]}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_fulfillment", "merchant_x_quote_read_only", "merchant_y_owner", "buyer_a"]),
            CommandScenario("merchant_cancel", {"appointmentId": ids["apt_mer_cancel_id"]}, ctx_buyer(), ["merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_quote_read_only", "merchant_x_wholesale_edit_only", "merchant_y_owner", "merchant_x_quote_reply_only"]),
            CommandScenario("merchant_cancel_clearance", {"appointmentId": ids["apt_mer_cancel_clr_id"]}, ctx_buyer(), ["merchant_x_clearance_only"]),
        ],
        "CART_CHANGE": [
            CommandScenario("main", {"listingId": ids["offer_editable_id"], "quantity": 2, "expectedVersion": meta["cart_a_version"]}, ResourceContext(), ["anonymous", "disabled_user", "buyer_a"])
        ],
        "CART_BATCH_CHANGE": [
            CommandScenario("main", {"items": [{"listingId": ids["offer_editable_id"], "quantity": 2}]}, ResourceContext(), ["anonymous", "disabled_user", "buyer_a"])
        ],
        "CHECKOUT_PREVIEW": [
            CommandScenario("main", {"selections": [{"listingId": ids["offer_editable_id"], "quantity": 2, "quotationId": ""}], "delivery": del_a}, ResourceContext(), ["anonymous", "disabled_user", "buyer_a"])
        ],
        "ORDER_PLACE": [
            CommandScenario("main", {"checkoutQuoteId": ids["quote_for_place_id"]}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "CATEGORY_SAVE": [
            CommandScenario("main", {"code": "GENERAL", "name": "日用百货", "parentCode": "", "scenes": ["WHOLESALE", "CLEARANCE"], "sortOrder": 10, "enabled": True}, ResourceContext(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_merchant_review_only", "platform_clearance_only", "platform_wholesale_only", "platform_role_mgr", "platform_catalog_only"])
        ],
        "CLEARANCE_CREATE": [
            CommandScenario(
                "cross_owner_evidence",
                {
                    "merchantId": mx, "title": "阶段0清仓跨属主图测试", "category": "EQUIPMENT", "saleMode": "PIECE",
                    "assets": [{"assetRef": f"P0-CCX-{uuid.uuid4().hex[:6]}", "name": "货架", "quantity": 2, "unit": "组"}],
                    "priceCents": 8800, "negotiable": False,
                    "disclosure": {"condition": "USED_EQUIPMENT", "defects": "无明显瑕疵", "manufactureYear": 2024, "publicLocation": "杭州", "images": [ids["my_prod_img"]], "handoverTerms": "现场清点", "afterSalesTerms": "仅测试", "policyVersion": "p0-1"},
                    "deliveryMethods": ["SHIP"], "deliveryFeeCents": 500, "expiresAt": _future_iso(72),
                },
                ctx_mer(),
                ["merchant_x_clearance_create_only"],
                force_deny_pattern="forbidden_scope",
                allowed_deny_statuses=(404,),
                expected_error_code="NOT_FOUND",
            ),
            CommandScenario(
                "main",
                {
                    "merchantId": mx, "title": "阶段0权限校验清仓品", "category": "EQUIPMENT", "saleMode": "PIECE",
                    "assets": [{"assetRef": f"P0-CC-{uuid.uuid4().hex[:6]}", "name": "货架", "quantity": 3, "unit": "组"}],
                    "priceCents": 8800, "negotiable": False,
                    "disclosure": {"condition": "USED_EQUIPMENT", "defects": "无明显瑕疵", "manufactureYear": 2024, "publicLocation": "杭州", "images": [ids["clr_cr_prod_img"]], "handoverTerms": "现场清点", "afterSalesTerms": "仅测试", "policyVersion": "p0-1"},
                    "deliveryMethods": ["SHIP"], "deliveryFeeCents": 500, "expiresAt": _future_iso(72),
                },
                ctx_mer(),
                ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_clearance_only", "merchant_x_wholesale_create_only", "merchant_x_shop_edit_only", "merchant_y_owner", "merchant_x_clearance_create_only"],
            )
        ],
        "CLEARANCE_REVISE": [
            CommandScenario(
                "cross_owner_evidence",
                {
                    "lotId": ids["lot_suspend_revise_id"], "expectedVersion": meta["lot_suspend_revise_version"], "title": "阶段0清仓修订跨属主图测试",
                    "priceCents": 14500, "negotiable": True,
                    "disclosure": {"condition": "USED_EQUIPMENT", "defects": "已复查", "manufactureYear": 2024, "publicLocation": "杭州测试仓", "images": [ids["my_prod_img"]], "handoverTerms": "当面核验", "afterSalesTerms": "仅测试", "policyVersion": "p0-2"},
                    "deliveryMethods": ["SHIP"], "deliveryFeeCents": 500, "expiresAt": _future_iso(120),
                },
                ctx_mer(),
                ["merchant_x_clearance_only"],
                force_deny_pattern="forbidden_scope",
                allowed_deny_statuses=(404,),
                expected_error_code="NOT_FOUND",
            ),
            CommandScenario(
                "cross_merchant_supplier",
                {
                    "lotId": ids["lot_suspend_revise_id"], "expectedVersion": meta["lot_suspend_revise_version"], "title": "阶段0清仓修订跨商家代发测试",
                    "priceCents": 14500, "negotiable": True,
                    "disclosure": {"condition": "USED_EQUIPMENT", "defects": "已复查", "manufactureYear": 2024, "publicLocation": "杭州测试仓", "images": [ids["clr_ed_prod_img"]], "handoverTerms": "当面核验", "afterSalesTerms": "仅测试", "policyVersion": "p0-2"},
                    "deliveryMethods": ["SHIP"], "deliveryFeeCents": 500, "expiresAt": _future_iso(120),
                    "fulfillmentMode": "SUPPLIER_DROPSHIP", "supplierId": ids["supplier_y_id"], "supplierSkuCode": "SUP-Y-CROSS-CLR", "supplierCostCents": 1000,
                },
                ctx_mer(),
                ["merchant_x_clearance_only"],
                force_deny_pattern="cross_merchant",
                allowed_deny_statuses=(422,),
                expected_error_code="SUPPLIER_MERCHANT_MISMATCH",
            ),
            CommandScenario(
                "main",
                {
                    "lotId": ids["lot_suspend_revise_id"], "expectedVersion": meta["lot_suspend_revise_version"], "title": "阶段0修订后清仓批次",
                    "priceCents": 14500, "negotiable": True,
                    "disclosure": {"condition": "USED_EQUIPMENT", "defects": "已复查", "manufactureYear": 2024, "publicLocation": "杭州测试仓", "images": [ids["clr_ed_prod_img"]], "handoverTerms": "当面核验", "afterSalesTerms": "仅测试", "policyVersion": "p0-2"},
                    "deliveryMethods": ["SHIP"], "deliveryFeeCents": 500, "expiresAt": _future_iso(120),
                },
                ctx_mer(),
                ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_clearance_create_only", "merchant_x_wholesale_edit_only", "merchant_y_owner", "merchant_x_clearance_only"],
            )
        ],
        "WHOLESALE_MIXED": [
            CommandScenario("main", {"merchantId": mx, "thresholdType": "AMOUNT", "minimum": 5000, "waiveSkuMinimum": False, "quantityUnit": ""}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_clearance_create_only", "merchant_x_wholesale_edit_only", "merchant_y_owner", "merchant_x_wholesale_create_only"])
        ],
        "WHOLESALE_CREATE": [
            CommandScenario(
                "cross_owner_evidence",
                {
                    "merchantId": my, "spuId": f"spu-p0-xev-{uuid.uuid4().hex[:6]}", "skuCode": f"SKU-P0-XEV-{uuid.uuid4().hex[:6]}",
                    "title": "阶段0跨属主凭证拦截测试", "category": "HARDWARE", "unit": "件", "minOrderQty": 1, "purchaseStep": 1,
                    "tiers": [{"threshold": 1, "unitPriceCents": 500}], "mixedGroupId": "", "deliveryMethods": ["SHIP"],
                    "deliveryFeeCents": 100, "description": "跨属主凭证测试", "images": [ids["mx_prod_img"]], "stock": 10,
                },
                ctx_mer(mx),
                ["merchant_y_owner"],
            ),
            CommandScenario(
                "main",
                {
                    "merchantId": mx, "spuId": f"spu-p0-wc-{uuid.uuid4().hex[:6]}", "skuCode": f"SKU-P0-WC-{uuid.uuid4().hex[:6]}",
                    "title": "阶段0权限校验批发品", "category": "GENERAL", "unit": "件", "minOrderQty": 1, "purchaseStep": 1,
                    "tiers": [{"threshold": 1, "unitPriceCents": 500}], "mixedGroupId": "", "deliveryMethods": ["SHIP"],
                    "deliveryFeeCents": 100, "description": "测试商品", "images": [ids["wh_cr_prod_img"]], "stock": 50,
                },
                ctx_mer(),
                ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_clearance_create_only", "merchant_x_wholesale_edit_only", "merchant_y_owner", "merchant_x_wholesale_create_only"],
            ),
        ],
        "WHOLESALE_REPRICE": [
            CommandScenario("main", {"offerId": ids["offer_revise_target_id"], "expectedVersion": meta["offer_revise_target_version"], "minOrderQty": 2, "purchaseStep": 1, "tiers": [{"threshold": 1, "unitPriceCents": 1150}]}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_wholesale_create_only", "merchant_x_clearance_only", "merchant_y_owner", "merchant_x_wholesale_edit_only"])
        ],
        "WHOLESALE_REVISE": [
            CommandScenario(
                "cross_owner_evidence",
                {"offerId": ids["offer_revise_target_id"], "expectedVersion": meta["offer_revise_target_version"] + 1, "title": "阶段0批发修订跨属主图测试", "description": "跨属主图", "images": [ids["my_prod_img"]], "deliveryMethods": ["SHIP"], "deliveryFeeCents": 100},
                ctx_mer(),
                ["merchant_x_wholesale_edit_only"],
                force_deny_pattern="forbidden_scope",
                allowed_deny_statuses=(404,),
                expected_error_code="NOT_FOUND",
            ),
            CommandScenario(
                "cross_merchant_supplier",
                {"offerId": ids["offer_revise_target_id"], "expectedVersion": meta["offer_revise_target_version"] + 1, "title": "阶段0批发修订跨商家代发测试", "description": "跨商家代发", "images": [ids["wh_ed_prod_img"]], "deliveryMethods": ["SHIP"], "deliveryFeeCents": 100, "fulfillmentMode": "SUPPLIER_DROPSHIP", "supplierId": ids["supplier_y_id"], "supplierSkuCode": "SUP-Y-CROSS-WH", "supplierCostCents": 200},
                ctx_mer(),
                ["merchant_x_wholesale_edit_only"],
                force_deny_pattern="cross_merchant",
                allowed_deny_statuses=(422,),
                expected_error_code="SUPPLIER_MERCHANT_MISMATCH",
            ),
            CommandScenario("main", {"offerId": ids["offer_revise_target_id"], "expectedVersion": meta["offer_revise_target_version"] + 1, "title": "阶段0修订后批发品", "description": "已更新描述", "images": [ids["wh_ed_prod_img"]], "deliveryMethods": ["SHIP"], "deliveryFeeCents": 100}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_wholesale_create_only", "merchant_x_clearance_only", "merchant_y_owner", "merchant_x_wholesale_edit_only"]),
        ],
        "LISTING_REVIEW": [
            CommandScenario(
                "clearance",
                {"listingId": ids["lot_pending_id"], "expectedContentVersion": meta["lot_pending_version"], "approve": True, "reason": "平台清仓单场景审核通过"},
                ctx_mer(branch="clearance"),
                ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_merchant_review_only", "platform_wholesale_only", "platform_catalog_only", "dual_role_insider", "platform_clearance_only"],
            ),
            CommandScenario(
                "wholesale",
                {"listingId": ids["offer_pending_wh_id"], "expectedContentVersion": meta["offer_pending_wh_version"], "approve": True, "reason": "平台批发单场景审核通过"},
                ctx_mer(branch="wholesale"),
                ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_merchant_review_only", "platform_clearance_only", "platform_catalog_only", "dual_role_insider", "platform_wholesale_only"],
            ),
        ],
        "LISTING_SUSPEND": [
            CommandScenario("merchant_clearance", {"listingId": ids["lot_pending_id"], "reason": "阶段0清仓单场景下架验证"}, ctx_mer(branch="clearance"), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_wholesale_edit_only", "merchant_y_owner", "dual_fulfillment_insider", "merchant_x_clearance_only"]),
            CommandScenario("platform_clearance", {"listingId": ids["lot_plat_suspend_id"], "reason": "平台目录管理清仓下架"}, ctx_mer(branch="clearance"), ["platform_finance", "platform_support", "platform_merchant_review_only", "platform_clearance_only", "platform_wholesale_only", "dual_fulfillment_insider", "platform_catalog_only"]),
            CommandScenario("merchant_wholesale", {"listingId": ids["offer_mer_suspend_id"], "reason": "阶段0批发编辑岗下架验证"}, ctx_mer(branch="wholesale"), ["merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_clearance_only", "merchant_x_wholesale_create_only", "merchant_y_owner", "merchant_x_wholesale_edit_only"]),
            CommandScenario("platform_wholesale", {"listingId": ids["offer_plat_suspend_id"], "reason": "平台目录管理批发下架"}, ctx_mer(branch="wholesale"), ["platform_finance", "platform_support", "platform_merchant_review_only", "platform_clearance_only", "platform_wholesale_only", "dual_fulfillment_insider", "platform_catalog_only"]),
        ],
        "LISTING_RESUBMIT": [
            CommandScenario("clearance", {"listingId": ids["lot_pending_id"]}, ctx_mer(branch="clearance"), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_wholesale_edit_only", "merchant_y_owner", "merchant_x_clearance_only"]),
            CommandScenario("wholesale", {"listingId": ids["offer_suspended_resubmit_id"]}, ctx_mer(branch="wholesale"), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_clearance_only", "merchant_x_wholesale_create_only", "merchant_y_owner", "merchant_x_wholesale_edit_only"]),
        ],
        "EVIDENCE_UPLOAD": [
            CommandScenario("invoice_pdf", {"mediaType": "application/pdf", "base64": PDF_B64, "purpose": "INVOICE"}, ResourceContext(branch="invoice"), ["anonymous", "buyer_a", "merchant_x_owner", "disabled_user", "platform_reviewer", "platform_support", "platform_order_read_only", "platform_auditor", "platform_payment_verify_only", "platform_recon_only"]),
            CommandScenario("warehouse_receipt_pdf", {"mediaType": "application/pdf", "base64": PDF_B64, "purpose": "WAREHOUSE_RECEIPT"}, ResourceContext(branch="warehouse_receipt"), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_recon_only", "platform_reviewer", "platform_order_read_only", "platform_auditor", "platform_aftersales_decide_only"]),
            CommandScenario("general_png", {"mediaType": "image/png", "base64": PNG_B64, "purpose": "PRODUCT"}, ResourceContext(branch="general"), ["anonymous", "disabled_user", "buyer_a"]),
        ],
        "FINANCE_RECONCILE": [
            CommandScenario("main", {"merchantId": mx, "sourceReference": f"P0-REC-{uuid.uuid4().hex[:6]}", "rows": []}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_order_read_only", "platform_payment_verify_only", "platform_recon_only"])
        ],
        "IDENTITY_DELETE_ACCOUNT": [
            CommandScenario("main", {"confirmation": "DELETE"}, ResourceContext(), ["anonymous", "disabled_user", "deletable_buyer"])
        ],
        "PLATFORM_ROLES": [
            CommandScenario("main", {"userId": p["platform_support"].user_id, "roles": ["SUPPORT"]}, ResourceContext(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_role_mgr", "platform_admin"])
        ],
        "PLATFORM_USER_STATUS": [
            CommandScenario("main", {"userId": p["disabled_user"].user_id, "enabled": False, "reason": "保持禁用验证"}, ResourceContext(target_user_id=p["disabled_user"].user_id), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_role_mgr", "platform_admin"]),
            CommandScenario("self_disable", {"userId": p["platform_admin"].user_id, "enabled": False, "reason": "禁止禁用自己"}, ResourceContext(target_user_id=p["platform_admin"].user_id), ["platform_admin"]),
        ],
        "ROLE_CREATE": [
            CommandScenario("merchant", {"scopeType": "MERCHANT", "scopeId": mx, "code": f"P0_RC_{uuid.uuid4().hex[:6].upper()}", "name": "阶段0新建商家角色", "permissions": ["merchant.staff.manage"]}, ctx_mer(branch="merchant"), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"]),
            CommandScenario("merchant_escalation", {"scopeType": "MERCHANT", "scopeId": mx, "code": f"P0_ESC_{uuid.uuid4().hex[:6].upper()}", "name": "阶段0超子集提权测试角色", "permissions": ["merchant.order.ship"]}, ctx_mer(branch="merchant", requested_permissions=("merchant.order.ship",)), ["merchant_x_staff_mgr"]),
            CommandScenario("platform", {"scopeType": "PLATFORM", "scopeId": "", "code": f"P0_PR_{uuid.uuid4().hex[:6].upper()}", "name": "阶段0新建平台角色", "permissions": ["platform.order.read"]}, ResourceContext(branch="platform"), ["platform_finance", "platform_role_mgr", "merchant_x_owner", "platform_admin"]),
        ],
        "ROLE_UPDATE": [
            CommandScenario("merchant", {"roleId": ids["custom_role_staff_subset_id"], "name": "阶段0更新后纯员管角色", "permissions": ["merchant.staff.manage"], "enabled": True}, ctx_mer(branch="merchant"), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"]),
            CommandScenario("merchant_escalation", {"roleId": ids["custom_role_inv_subset_id"], "name": "阶段0超子集提权更新", "permissions": ["merchant.inventory.read", "merchant.order.ship"], "enabled": True}, ctx_mer(branch="merchant", requested_permissions=("merchant.inventory.read", "merchant.order.ship")), ["merchant_x_staff_mgr"]),
            CommandScenario("merchant_escalation_existing_role", {"roleId": ids["custom_role_mx_id"], "name": "阶段0降权篡改高权角色测试", "permissions": ["merchant.inventory.read"], "enabled": True}, ctx_mer(branch="merchant", requested_permissions=("merchant.order.read",)), ["merchant_x_staff_mgr"]),
            CommandScenario("platform", {"roleId": ids["custom_role_plat_id"], "name": "阶段0更新平台角色", "permissions": ["platform.order.read"], "enabled": True}, ResourceContext(branch="platform"), ["platform_finance", "platform_role_mgr", "merchant_x_owner", "platform_admin"]),
        ],
        "ROLE_BINDING": [
            CommandScenario("merchant", {"userId": p["merchant_x_staff_mgr"].user_id, "scopeType": "MERCHANT", "scopeId": mx, "roleId": ids["custom_role_staff_subset_id"], "enabled": True}, ctx_mer(branch="merchant", target_user_id=p["merchant_x_staff_mgr"].user_id), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"]),
            CommandScenario("merchant_non_owner_self", {"userId": p["merchant_x_staff_mgr"].user_id, "scopeType": "MERCHANT", "scopeId": mx, "roleId": ids["custom_role_inv_subset_id"], "enabled": True}, ctx_mer(branch="merchant", target_user_id=p["merchant_x_staff_mgr"].user_id), ["merchant_x_staff_mgr"]),
            CommandScenario("merchant_escalation", {"userId": p["member_target_user"].user_id, "scopeType": "MERCHANT", "scopeId": mx, "roleId": ids["custom_role_mx_id"], "enabled": True}, ctx_mer(branch="merchant", target_user_id=p["member_target_user"].user_id, requested_permissions=("merchant.order.read",)), ["merchant_x_staff_mgr"]),
            CommandScenario("merchant_escalation_unbind", {"userId": p["merchant_x_fulfillment"].user_id, "scopeType": "MERCHANT", "scopeId": mx, "roleId": ids["custom_role_mx_id"], "enabled": False}, ctx_mer(branch="merchant", target_user_id=p["merchant_x_fulfillment"].user_id, requested_permissions=("merchant.order.read",)), ["merchant_x_staff_mgr"]),
            CommandScenario("merchant_cross_scope_role", {"userId": p["member_target_user"].user_id, "scopeType": "MERCHANT", "scopeId": mx, "roleId": ids["custom_role_plat_id"], "enabled": True}, ctx_mer(branch="merchant", target_user_id=p["member_target_user"].user_id), ["merchant_x_owner"], force_deny_pattern="forbidden_scope", allowed_deny_statuses=(422,), expected_error_code="ROLE_SCOPE_MISMATCH"),
            CommandScenario("merchant_cross_merchant_role", {"userId": p["member_target_user"].user_id, "scopeType": "MERCHANT", "scopeId": mx, "roleId": ids["custom_role_my_id"], "enabled": True}, ctx_mer(branch="merchant", target_user_id=p["member_target_user"].user_id), ["merchant_x_owner"], force_deny_pattern="cross_merchant", allowed_deny_statuses=(422,), expected_error_code="ROLE_SCOPE_MISMATCH"),
            CommandScenario("platform", {"userId": p["platform_support"].user_id, "scopeType": "PLATFORM", "scopeId": "", "roleId": ids["custom_role_plat_id"], "enabled": True}, ResourceContext(branch="platform", target_user_id=p["platform_support"].user_id), ["platform_finance", "platform_role_mgr", "merchant_x_owner", "platform_admin"]),
            CommandScenario("platform_self_bind", {"userId": p["platform_admin"].user_id, "scopeType": "PLATFORM", "scopeId": "", "roleId": ids["custom_role_plat_id"], "enabled": True}, ResourceContext(branch="platform", target_user_id=p["platform_admin"].user_id), ["platform_admin"]),
        ],
        "INVENTORY_ADJUST": [
            CommandScenario("main", {"stockId": ids["inventory_x_id"], "delta": 1, "expectedVersion": meta["inv_x_version"], "reason": "阶段0盘盈鉴权测试"}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_inv_only", "merchant_x_shop_edit_only", "merchant_y_owner", "merchant_x_inv_adjust_only"])
        ],
        "INVENTORY_VERIFY_LEGACY_RESTOCK_UNIT": [
            CommandScenario("main", {"afterSalesId": ids["as_applied_review_id"], "lineId": ids["ord_as_open_line_id"], "unitNumber": 1, "physicalUnitRef": "TAG-P0-01", "physicalEvidenceId": ids["buyer_a_as_ev"], "reason": "历史返仓鉴权探测"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_order_read_only", "dual_role_insider", "platform_aftersales_decide_only"]),
            CommandScenario("self_owner", {"afterSalesId": ids["as_sup_self_disputed_id"], "lineId": ids["ord_sup_self_line_id"], "unitNumber": 1, "physicalUnitRef": "TAG-P0-OWN", "physicalEvidenceId": ids["sup_as_ev"], "reason": "客服自购历史返仓自仲应拦截"}, ResourceContext(owner_user_id=sup_uid, merchant_id=mx), ["platform_support"]),
        ],
        "INVENTORY_RECORD_LEGACY_STOCKTAKE": [
            CommandScenario("main", {"stockId": ids["inventory_x_id"], "expectedVersion": 0, "countedOnHand": 100, "physicalEvidenceId": ids["buyer_a_as_ev"], "reason": "历史盘点鉴权探测", "units": [], "originalUnits": []}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_order_read_only", "dual_role_insider", "platform_aftersales_decide_only"]),
            CommandScenario("self_owner", {"stockId": ids["offer_sup_self_id"], "expectedVersion": 0, "countedOnHand": 20, "physicalEvidenceId": ids["sup_as_ev"], "reason": "客服自购历史盘点独立盘点人拦截", "units": [], "originalUnits": []}, ResourceContext(owner_user_id=sup_uid, merchant_id=mx), ["platform_support"]),
        ],
        "INVENTORY_VERIFY_LEGACY_FULFILLMENT": [
            CommandScenario("main", {"stockId": ids["inventory_x_id"], "orderId": ids["buyer_a_order_paid_id"], "expectedVersion": 0, "physicalEvidenceId": ids["buyer_a_as_ev"], "reason": "历史履约核验鉴权探测"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_order_read_only", "dual_role_insider", "platform_aftersales_decide_only"]),
            CommandScenario("self_owner", {"stockId": ids["offer_sup_self_id"], "orderId": ids["ord_sup_self_id"], "expectedVersion": 0, "physicalEvidenceId": ids["sup_as_ev"], "reason": "客服自购历史履约自仲应拦截"}, ResourceContext(owner_user_id=sup_uid, merchant_id=mx), ["platform_support"]),
        ],
        "INVOICE_PROFILE_SAVE": [
            CommandScenario("update", {"profileId": ids["buyer_a_inv_profile_id"], "invoiceType": "NORMAL", "buyerKind": "ENTERPRISE", "title": "更新后企业抬头", "taxId": "91330100MA27P00002", "email": "inv@example.com"}, ctx_buyer(branch="update"), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"]),
            CommandScenario("create", {"invoiceType": "NORMAL", "buyerKind": "PERSONAL", "title": "新建个人抬头", "email": "new@example.com"}, ResourceContext(branch="create"), ["anonymous", "disabled_user", "buyer_b"]),
        ],
        "INVOICE_PROFILE_DELETE": [
            CommandScenario("main", {"profileId": ids["inv_prof_del_id"]}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "INVOICE_REQUEST": [
            CommandScenario("cross_buyer_profile", {"orderId": ids["ord_inv_req_id"], "profileId": ids["buyer_b_profile_id"]}, ResourceContext(owner_user_id=p["buyer_b"].user_id, merchant_id=mx), ["buyer_a"]),
            CommandScenario("main", {"orderId": ids["ord_inv_req_id"], "profileId": ids["buyer_a_inv_profile_id"]}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"]),
        ],
        "INVOICE_ISSUE": [
            CommandScenario("cross_owner_evidence", {"invoiceId": ids["inv_issue_req_id"], "invoiceNo": f"P0-ISS-XEV-{uuid.uuid4().hex[:6]}", "evidenceId": ids["dual_red_pdf"]}, ctx_buyer(), ["platform_finance"], force_deny_pattern="forbidden_scope", allowed_deny_statuses=(404,), expected_error_code="NOT_FOUND"),
            CommandScenario("main", {"invoiceId": ids["inv_issue_req_id"], "invoiceNo": f"P0-ISS-{uuid.uuid4().hex[:6]}", "evidenceId": ids["pv_issue_pdf"]}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            CommandScenario("maker_checker_self_buyer", {"invoiceId": ids["inv_fin_self_id"], "invoiceNo": f"P0-MC-ISS-{uuid.uuid4().hex[:6]}", "evidenceId": ids["fin_issue_pdf"]}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx), ["platform_finance"]),
        ],
        "INVOICE_REJECT": [
            CommandScenario("main", {"invoiceId": ids["inv_reject_req_id"], "reason": "抬头信息核验驳回"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            CommandScenario("maker_checker_self_buyer", {"invoiceId": ids["inv_fin_self_id"], "reason": "财务自购自驳应拦截"}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx), ["platform_finance"]),
        ],
        "INVOICE_MARK_RED_FLUSHED": [
            CommandScenario("cross_owner_evidence", {"invoiceId": ids["inv_red_req_id"], "redFlushInvoiceNo": f"P0-RED-XEV-{uuid.uuid4().hex[:6]}", "redFlushEvidenceId": ids["dual_red_pdf"], "actualRedAmountCents": meta["inv_red_amount"]}, ctx_buyer(), ["platform_finance"], force_deny_pattern="forbidden_scope", allowed_deny_statuses=(404,), expected_error_code="NOT_FOUND"),
            CommandScenario("maker_checker_insider", {"invoiceId": ids["inv_red_req_id"], "redFlushInvoiceNo": f"P0-RED-MC-{uuid.uuid4().hex[:6]}", "redFlushEvidenceId": ids["dual_red_pdf"], "actualRedAmountCents": meta["inv_red_amount"]}, ctx_buyer(), ["dual_role_insider"]),
            CommandScenario("maker_checker_self_buyer", {"invoiceId": ids["inv_fin_self_id"], "redFlushInvoiceNo": f"P0-RED-SB-{uuid.uuid4().hex[:6]}", "redFlushEvidenceId": ids["fin_red_pdf"], "actualRedAmountCents": meta["inv_red_amount"]}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx), ["platform_finance"]),
            CommandScenario("main", {"invoiceId": ids["inv_red_req_id"], "redFlushInvoiceNo": f"P0-RED-{uuid.uuid4().hex[:6]}", "redFlushEvidenceId": ids["pv_red_pdf"], "actualRedAmountCents": meta["inv_red_amount"]}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "platform_payment_verify_only"]),
        ],
        "MERCHANT_REVIEW": [
            CommandScenario("main", {"merchantId": ids["merchant_applied_id"], "approve": True, "reason": "阶段0准入审核通过", "payeeRef": f"p0-review-payee-{uuid.uuid4().hex[:8]}", "sellerType": "MERCHANT"}, ctx_mer(ids["merchant_applied_id"]), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_clearance_only", "platform_wholesale_only", "platform_catalog_only", "platform_merchant_review_only"]),
            CommandScenario("self_approval", {"merchantId": mx, "approve": True, "reason": "内部人自审应拦截", "payeeRef": "noop"}, ctx_mer(mx), ["dual_role_insider"]),
        ],
        "MERCHANT_SELLER_TYPE": [
            CommandScenario("main", {"merchantId": ids["merchant_suspend_target_id"], "sellerType": "FACTORY", "reason": "核定卖家类型"}, ctx_mer(ids["merchant_suspend_target_id"]), ["anonymous", "merchant_x_owner", "platform_finance", "platform_wholesale_only", "platform_catalog_only", "platform_merchant_review_only"]),
            CommandScenario("self_approval", {"merchantId": mx, "sellerType": "SELF_OPERATED", "reason": "内部人自改应拦截"}, ctx_mer(mx), ["dual_role_insider"]),
        ],
        "MERCHANT_RESUBMIT": [
            CommandScenario("cross_owner_evidence", {"merchantId": ids["merchant_rejected_id"], "qualificationRef": ids["mx_qual_img"], "categories": ["GENERAL"]}, ResourceContext(owner_user_id=p["temp_merchant_owner"].user_id, merchant_id=ids["merchant_rejected_id"]), ["temp_merchant_owner"], force_deny_pattern="forbidden_scope", allowed_deny_statuses=(404,), expected_error_code="NOT_FOUND"),
            CommandScenario("main", {"merchantId": ids["merchant_rejected_id"], "qualificationRef": ids["tmp_qual"], "categories": ["GENERAL"]}, ResourceContext(owner_user_id=p["temp_merchant_owner"].user_id, merchant_id=ids["merchant_rejected_id"]), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "temp_merchant_owner"]),
        ],
        "MERCHANT_SUSPEND": [
            CommandScenario("main", {"merchantId": ids["merchant_suspend_target_id"], "reason": "阶段0暂停商家验证"}, ctx_mer(ids["merchant_suspend_target_id"]), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_wholesale_only", "platform_catalog_only", "platform_merchant_review_only"]),
            CommandScenario("self_approval", {"merchantId": mx, "reason": "内部人自停应拦截"}, ctx_mer(mx), ["dual_role_insider"]),
        ],
        "MERCHANT_RESTORE": [
            CommandScenario("main", {"merchantId": ids["merchant_suspend_target_id"], "reason": "阶段0恢复商家验证"}, ctx_mer(ids["merchant_suspend_target_id"]), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_wholesale_only", "platform_catalog_only", "platform_merchant_review_only"]),
            CommandScenario("self_approval", {"merchantId": mx, "reason": "内部人自复应拦截"}, ctx_mer(mx), ["dual_role_insider"]),
        ],
        "MERCHANT_STOREFRONT": [
            CommandScenario("cross_owner_logo", {"merchantId": mx, "shopName": "易富路自营供应链中心", "logoRef": ids["my_prod_img"], "intro": "阶段0跨属主店铺头像测试", "servicePhone": "0571-86801100", "pickupAddress": "杭州市上城区解放路168号"}, ctx_mer(), ["merchant_x_shop_edit_only"], force_deny_pattern="forbidden_scope", allowed_deny_statuses=(404,), expected_error_code="NOT_FOUND"),
            CommandScenario("main", {"merchantId": mx, "shopName": "易富路自营供应链中心", "logoRef": ids["shop_edit_prod_img"], "intro": "阶段0店铺更新", "servicePhone": "0571-86801100", "pickupAddress": "杭州市上城区解放路168号"}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_wholesale_edit_only", "merchant_x_quote_read_only", "merchant_y_owner", "merchant_x_shop_edit_only"]),
        ],
        "MERCHANT_PICKUP_POINT_CREATE": [
            CommandScenario("main", {"merchantId": mx, "name": "阶段0测试自提点", "address": "杭州市测试路10号", "contactPhone": "0571-80009999", "businessHours": "09:00-18:00"}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_order_read_only", "merchant_x_quote_read_only", "merchant_y_owner", "merchant_x_shop_edit_only", "merchant_x_ship_only", "merchant_x_pickup_verify_only"])
        ],
        "MERCHANT_PICKUP_POINT_UPDATE": [
            CommandScenario("main", {"pickupPointId": ids["pickup_point_x_id"], "name": "易富路一号总店（城中自提点）", "address": "杭州市上城区解放路168号易富路大厦一楼自提区", "contactPhone": "0571-86801101", "businessHours": "08:30-20:30", "enabled": True}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_order_read_only", "merchant_x_quote_read_only", "merchant_y_owner", "merchant_x_shop_edit_only", "merchant_x_ship_only", "merchant_x_pickup_verify_only"])
        ],
        "MERCHANT_MEMBER": [
            CommandScenario("main", {"merchantId": mx, "userId": p["member_target_user"].user_id, "roles": []}, ctx_mer(target_user_id=p["member_target_user"].user_id), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"]),
            CommandScenario("non_owner_self", {"merchantId": mx, "userId": p["merchant_x_staff_mgr"].user_id, "roles": []}, ctx_mer(target_user_id=p["merchant_x_staff_mgr"].user_id), ["merchant_x_staff_mgr"]),
            CommandScenario("merchant_escalation", {"merchantId": mx, "userId": p["member_target_user"].user_id, "roles": ["FULFILLMENT"]}, ctx_mer(target_user_id=p["member_target_user"].user_id, requested_permissions=("merchant.order.ship",)), ["merchant_x_staff_mgr"]),
            CommandScenario("merchant_escalation_revoke", {"merchantId": mx, "userId": p["merchant_x_fulfillment"].user_id, "roles": []}, ctx_mer(target_user_id=p["merchant_x_fulfillment"].user_id, requested_permissions=("merchant.order.ship",)), ["merchant_x_staff_mgr"]),
        ],
        "ORDER_CANCEL": [
            CommandScenario("main", {"orderId": ids["order_for_cancel_id"]}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "PAYMENT_CREATE": [
            CommandScenario("main", {"orderId": ids["order_for_pay_create_id"], "channel": "TEST"}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "PAYMENT_VOUCHER": [
            CommandScenario("cross_owner_evidence", {"paymentId": ids["seeded_bank_payment_id"], "evidenceIds": [ids["buyer_b_pay_ev"]], "payerNote": "引用他人付款凭证应404"}, ResourceContext(owner_user_id=p["buyer_b"].user_id, merchant_id=mx), ["buyer_a"]),
            CommandScenario("main", {"paymentId": ids["seeded_bank_payment_id"], "evidenceIds": [ids["buyer_a_pay_ev"]], "payerNote": "阶段0水单补充"}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"]),
        ],
        "PAYMENT_VERIFY_BANK": [
            CommandScenario("main", {"voucherId": ids["seeded_bank_voucher_id"], "approve": True, "bankReference": f"P0-BANK-REF-{uuid.uuid4().hex[:8]}", "amountCents": meta["seeded_bank_voucher_amount"], "payeeRef": meta["seeded_bank_voucher_payee"], "receivedAt": _past_iso(1), "note": "阶段0银行水单核验"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            CommandScenario("maker_checker_self_buyer", {"voucherId": ids["voucher_fin_self_bank_id"], "approve": True, "bankReference": f"P0-MC-VB-{uuid.uuid4().hex[:6]}", "amountCents": meta["voucher_fin_self_bank_amount"], "payeeRef": meta["voucher_fin_self_bank_payee"], "receivedAt": _past_iso(1), "note": "财务自购水单自审"}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx), ["platform_finance"]),
        ],
        "PAYMENT_CLAIM_BANK": [
            CommandScenario("main", {"orderId": ids["order_bank_claim_id"], "bankReference": f"P0-CLAIM-{uuid.uuid4().hex[:8]}", "amountCents": meta["order_bank_claim_amount"], "payeeRef": meta["order_bank_claim_payee"], "receivedAt": _past_iso(1), "note": "阶段0无水单银行认领"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            CommandScenario("maker_checker_self_owner", {"orderId": ids["ord_fin_self_bank_id"], "bankReference": f"P0-CLAIM-OWN-{uuid.uuid4().hex[:6]}", "amountCents": meta["voucher_fin_self_bank_amount"], "payeeRef": meta["voucher_fin_self_bank_payee"], "receivedAt": _past_iso(1), "note": "财务自购银行认领应拦截"}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx), ["platform_finance"]),
        ],
        "PAYMENT_TEST_CONFIRM": [
            CommandScenario("main", {"paymentId": ids["pay_test_pending_id"], "amountCents": meta["pay_test_amount"], "payeeRef": meta["pay_test_payee"], "providerTradeNo": f"TEST-P0-OK-{uuid.uuid4().hex[:8]}"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            CommandScenario("maker_checker_self_buyer", {"paymentId": ids["pay_fin_self_test_id"], "amountCents": meta["pay_fin_self_test_amount"], "payeeRef": meta["pay_fin_self_test_payee"], "providerTradeNo": f"TEST-MC-{uuid.uuid4().hex[:6]}"}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx), ["platform_finance"]),
        ],
        "PAYMENT_CLOSE_UNPAID": [
            CommandScenario("cross_order_payment", {"orderId": ids["order_bank_close_id"], "paymentId": ids["pay_test_pending_id"], "bankCheckReference": "P0-CROSS-ORDER-PAY-CHK"}, ctx_buyer(), ["platform_payment_verify_only"], force_deny_pattern="cross_buyer", allowed_deny_statuses=(422,), expected_error_code="PAYMENT_ORDER_MISMATCH"),
            CommandScenario("main", {"orderId": ids["order_bank_close_id"], "paymentId": ids["pay_bank_close_id"], "bankCheckReference": "P0-NO-FUNDS-CHECKED"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            CommandScenario("maker_checker_self_owner", {"orderId": ids["ord_fin_self_bank_id"], "paymentId": ids["pay_fin_self_bank_id"], "bankCheckReference": "P0-OWN-CLOSE-CHECKED"}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx), ["platform_finance"]),
        ],
        "PAYMENT_REVERSE_LATE": [
            CommandScenario("main", {"orderId": ids["buyer_a_order_paid_id"], "reason": "迟到支付冲正鉴权探测"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "platform_payment_verify_only"])
        ],
        "WECHAT_REFUND_ABNORMAL_RESOLVE": [
            CommandScenario("main", {"refundId": ids["refund_wx_id"], "offlineReference": f"OFFLINE-P0-{uuid.uuid4().hex[:8]}", "amountCents": meta["refund_wx_amount"], "refundedAt": _past_iso(1)}, ctx_buyer(requester_user_id=sx_uid), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "dual_role_insider", "platform_payment_verify_only"]),
            CommandScenario("maker_checker_same_finance", {"refundId": ids["refund_mc_wx_id"], "offlineReference": f"OFFLINE-MC-{uuid.uuid4().hex[:6]}", "amountCents": meta["refund_mc_wx_amount"], "refundedAt": _past_iso(1)}, ctx_buyer(requester_user_id=fin_uid), ["platform_finance"]),
            CommandScenario("maker_checker_self_owner", {"refundId": ids["refund_fin_self_wx_id"], "offlineReference": f"OFFLINE-OWN-{uuid.uuid4().hex[:6]}", "amountCents": meta["refund_fin_self_wx_amount"], "refundedAt": _past_iso(1)}, ResourceContext(owner_user_id=fin_uid, merchant_id=mx, requester_user_id=sx_uid), ["platform_finance"]),
        ],
        "QUOTATION_REQUEST": [
            CommandScenario("main", {"lotId": ids["published_clearance_id"], "quantity": 1, "message": "正向议价询盘"}, ResourceContext(), ["anonymous", "disabled_user", "buyer_a"])
        ],
        "QUOTATION_ISSUE": [
            CommandScenario("main", {"quotationId": ids["quote_req_id"], "goodsCents": 110000, "expiresAt": _future_iso(48)}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_quote_read_only", "merchant_x_clearance_only", "merchant_x_shop_edit_only", "merchant_y_owner", "merchant_x_quote_reply_only"]),
            CommandScenario("self_approval", {"quotationId": ids["quote_mx_self_id"], "goodsCents": 105000, "expiresAt": _future_iso(48)}, ResourceContext(owner_user_id=sx_uid, merchant_id=mx), ["merchant_x_owner"]),
        ],
        "QUOTATION_ACCEPT": [
            CommandScenario("main", {"quotationId": ids["quote_issued_id"]}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "QUOTATION_WITHDRAW": [
            CommandScenario("main", {"quotationId": ids["quote_withdraw_id"]}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_fulfillment", "merchant_x_quote_read_only", "merchant_y_owner", "buyer_a"]),
            CommandScenario("merchant_withdraw", {"quotationId": ids["quote_mer_withdraw_id"]}, ctx_buyer(), ["merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_quote_read_only", "merchant_x_clearance_only", "merchant_y_owner", "merchant_x_quote_reply_only"]),
        ],
        "SHIPMENT_CREATE": [
            CommandScenario("main", {"orderId": ids["buyer_a_order_paid_id"], "quantities": {ids["buyer_a_order_paid_line_id"]: 2}, "carrier": "顺丰速运", "carrierCode": "SF", "trackingNo": f"SF-P0-SHIP-{uuid.uuid4().hex[:8]}", "pickupLocation": "", "pickupExpiresAt": None}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_order_read_only", "merchant_x_pickup_verify_only", "merchant_y_owner", "merchant_x_ship_only"])
        ],
        "SHIPMENT_RECEIVE": [
            CommandScenario("main", {"shipmentId": ids["ship_for_receive_id"], "cumulative": {ids["buyer_a_order_paid_line_id"]: 2}}, ctx_buyer(), ["anonymous", "buyer_b", "merchant_x_owner", "buyer_a"])
        ],
        "SHIPMENT_ATTRIBUTE_HISTORICAL_REFUND": [
            CommandScenario("main", {"shipmentId": ids["ship_for_receive_id"], "lineId": ids["buyer_a_order_paid_line_id"], "quantity": 1, "reason": "历史在途退款归属鉴权探测"}, ctx_buyer(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_finance", "platform_order_read_only", "dual_role_insider", "platform_aftersales_decide_only"]),
            CommandScenario("self_owner", {"shipmentId": ids["ship_sup_self_id"], "lineId": ids["ord_sup_self_line_id"], "quantity": 1, "reason": "客服自购发货单归属自仲应拦截"}, ResourceContext(owner_user_id=sup_uid, merchant_id=mx), ["platform_support"]),
        ],
        "SHIPMENT_EXTEND_PICKUP": [
            CommandScenario("main", {"shipmentId": ids["ship_pickup_extra_id"], "pickupExpiresAt": _future_iso(120), "reason": "买家申请延期自提"}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_order_read_only", "merchant_x_pickup_verify_only", "merchant_y_owner", "merchant_x_ship_only"])
        ],
        "SHIPMENT_PICKUP": [
            CommandScenario("main", {"shipmentId": ids["ship_pickup_extra_id"], "code": ids["ship_pickup_extra_code"]}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_order_read_only", "merchant_x_ship_only", "merchant_y_owner", "merchant_x_pickup_verify_only"])
        ],
        "SHIPMENT_CORRECT_TRACKING": [
            CommandScenario("merchant", {"shipmentId": ids["ship_for_receive_id"], "carrier": "京东物流", "carrierCode": "JD", "trackingNo": f"JD-FIX-{uuid.uuid4().hex[:6]}", "reason": "更正运单号"}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_order_read_only", "merchant_x_pickup_verify_only", "merchant_y_owner", "supplier_other", "merchant_x_ship_only"]),
            CommandScenario("supplier", {"shipmentId": ids["ship_drop_a_id"], "carrier": "顺丰速运", "carrierCode": "SF", "trackingNo": f"SF-FIXA-{uuid.uuid4().hex[:6]}", "reason": "供应商更正单号"}, ResourceContext(merchant_id=mx, supplier_id=ids["supplier_x_id"]), ["supplier_other", "supplier_member"]),
        ],
        "DISPATCH_SHIP": [
            CommandScenario(
                "main",
                {"dispatchId": ids["dispatch_a_id"], "quantities": {meta["dispatch_a_line_id"]: 1}, "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-SUPA-{uuid.uuid4().hex[:6]}"},
                ResourceContext(merchant_id=mx, supplier_id=ids["supplier_x_id"]),
                ["anonymous", "buyer_a", "merchant_x_owner", "supplier_other", "supplier_member"],
                skip_reason="" if ids["dispatch_a_id"] and meta["dispatch_a_line_id"] else "缺少代发派单夹具",
            )
        ],
        "WECHAT_SHIPPING_RETRY": [
            CommandScenario("main", {"syncId": ids["wx_ship_sync_id"]}, ResourceContext(), ["anonymous", "buyer_a", "merchant_x_owner", "platform_reviewer", "platform_recon_only", "platform_payment_verify_only"], skip_reason="" if ids["wx_ship_sync_id"] else "缺少微信发货同步记录夹具")
        ],
        "ISSUE_WAYBILL": [
            CommandScenario("merchant", {"merchantId": mx, "orderId": ids["buyer_a_order_paid_id"], "carrierCode": "SF"}, ctx_mer(branch="merchant"), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_aftersales", "merchant_x_staff_mgr", "merchant_x_order_read_only", "merchant_x_pickup_verify_only", "merchant_y_owner", "merchant_x_ship_only"]),
            CommandScenario("merchant_confused_deputy", {"merchantId": my, "orderId": ids["buyer_a_order_paid_id"], "carrierCode": "SF"}, ctx_mer(mx, branch="merchant"), ["merchant_y_owner"]),
            CommandScenario("supplier", {"supplierId": ids["supplier_x_id"], "dispatchId": ids["dispatch_a_waybill_id"], "carrierCode": "SF"}, ResourceContext(merchant_id=mx, supplier_id=ids["supplier_x_id"], branch="supplier"), ["supplier_other", "buyer_a", "supplier_member"]),
            CommandScenario("supplier_confused_deputy", {"supplierId": ids["supplier_b_id"], "dispatchId": ids["dispatch_a_waybill_id"], "carrierCode": "SF"}, ResourceContext(merchant_id=mx, supplier_id=ids["supplier_x_id"], branch="supplier"), ["supplier_other"]),
        ],
        "SUPPLIER_API_SHIP": [
            CommandScenario("invalid_key", {"dispatchId": ids["dispatch_b_id"], "externalShipmentNo": f"ERP-BAD-{uuid.uuid4().hex[:6]}", "quantities": {ids["dispatch_b_line_id"]: 2}, "carrier": "京东物流", "carrierCode": "JD", "trackingNo": "JD-BAD-1"}, ResourceContext(supplier_id=ids["supplier_b_id"], has_valid_supplier_api_key=False), ["anonymous"], headers={"X-Supplier-Id": ids["supplier_b_id"], "X-Supplier-Key": "invalid-supplier-key"}),
            CommandScenario("cross_supplier", {"dispatchId": ids["dispatch_a_id"], "externalShipmentNo": f"ERP-CROSS-{uuid.uuid4().hex[:6]}", "quantities": {meta["dispatch_a_line_id"]: 1}, "carrier": "京东物流", "carrierCode": "JD", "trackingNo": "JD-CROSS-1"}, ResourceContext(supplier_id=ids["supplier_x_id"], authenticated_supplier_id=ids["supplier_b_id"], has_valid_supplier_api_key=True), ["anonymous"], headers={"X-Supplier-Id": ids["supplier_b_id"], "X-Supplier-Key": ids["supplier_b_api_key"]}),
            CommandScenario("valid_key", {"dispatchId": ids["dispatch_b_id"], "externalShipmentNo": f"ERP-P0-{uuid.uuid4().hex[:8]}", "quantities": {ids["dispatch_b_line_id"]: 2}, "carrier": "京东物流", "carrierCode": "JD", "trackingNo": f"JD-API-{uuid.uuid4().hex[:8]}"}, ResourceContext(supplier_id=ids["supplier_b_id"], authenticated_supplier_id=ids["supplier_b_id"], has_valid_supplier_api_key=True), ["anonymous"], headers={"X-Supplier-Id": ids["supplier_b_id"], "X-Supplier-Key": ids["supplier_b_api_key"]}),
        ],
        "SUPPLIER_CREATE": [
            CommandScenario("main", {"merchantId": mx, "name": "阶段0新增供应商", "contactName": "测试联系人", "contactPhone": "13911112222", "note": "权限验证"}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"])
        ],
        "SUPPLIER_UPDATE": [
            CommandScenario("main", {"supplierId": ids["supplier_b_id"], "name": "阶段0二号代发厂(更新)", "contactName": "林厂长", "contactPhone": "13900008899", "note": "已更新"}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"])
        ],
        "SUPPLIER_SET_STATE": [
            CommandScenario("main", {"supplierId": ids["supplier_b_id"], "state": "ACTIVE", "reason": "维持启用态验证"}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"])
        ],
        "SUPPLIER_SET_MEMBERS": [
            CommandScenario("main", {"supplierId": ids["supplier_b_id"], "memberUserIds": [p["supplier_other"].user_id]}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"])
        ],
        "SUPPLIER_REVOKE_API_KEY": [
            CommandScenario("main", {"supplierId": ids["supplier_b_id"]}, ctx_mer(), ["anonymous", "buyer_a", "merchant_x_catalog", "merchant_x_fulfillment", "merchant_x_aftersales", "merchant_x_inv_only", "merchant_y_owner", "merchant_x_staff_only"])
        ],
    }

    if cid == "MERCHANT_APPLY":
        ev_res = fx.client.command("evidence.upload", {"mediaType": "image/png", "base64": PNG_B64, "purpose": "QUALIFICATION"}, fx.token("applicant_user"))
        qual_id = ev_res.data["id"] if ev_res.status == 200 and isinstance(ev_res.data, dict) else ids["mx_qual_img"]
        return [
            CommandScenario("cross_owner_evidence", {"legalName": "阶段0引用他人资质入驻测试", "qualificationRef": ids["mx_qual_img"], "categories": ["GENERAL"]}, ResourceContext(), ["applicant_user"], force_deny_pattern="forbidden_scope", allowed_deny_statuses=(404,), expected_error_code="NOT_FOUND"),
            CommandScenario("main", {"legalName": "阶段0新入驻测试商家", "qualificationRef": qual_id, "categories": ["GENERAL"]}, ResourceContext(), ["anonymous", "disabled_user", "applicant_user"]),
        ]

    return specs.get(cid, [])
