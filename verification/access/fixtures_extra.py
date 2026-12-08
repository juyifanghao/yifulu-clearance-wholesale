#!/usr/bin/env python3
"""双人复核（Maker-Checker）、双角色自审冲突与多分支子场景夹具构造器（100% HTTP 黑盒）。"""
from __future__ import annotations

from typing import Any
import uuid

from http_client import BlackBoxClient


def build_extra_fixtures(
    client: BlackBoxClient,
    principals: dict[str, Any],
    ids: dict[str, str],
    meta: dict[str, Any],
    *,
    must_ok: Any,
    register_fn: Any,
    hydrate_fn: Any,
    upload_ev_fn: Any,
    place_paid_fn: Any,
    future_iso_fn: Any,
) -> None:
    """补充真实双人复核/自审冲突夹具与多分支业务夹具，写入 principals / ids / meta。"""
    admin = principals["platform_admin"]
    reviewer = principals["platform_reviewer"]
    finance = principals["platform_finance"]
    finance2 = principals["platform_finance_2"]
    buyer_a = principals["buyer_a"]
    seller_x = principals["merchant_x_owner"]
    seller_y = principals["merchant_y_owner"]
    catalog_x = principals["merchant_x_catalog"]
    fulfillment_x = principals["merchant_x_fulfillment"]
    support = principals["platform_support"]
    supplier_a = principals["supplier_member"]

    mx = ids["merchant_x_id"]
    my = ids["merchant_y_id"]
    offer_id = ids["offer_editable_id"]
    lot_id = ids["published_clearance_id"]
    delivery_a = meta["delivery_a"]

    # 1. 双角色利益冲突账号：既是商家 X 成员（CATALOG + AFTERSALES），又持有平台 REVIEWER + SUPPORT + FINANCE 角色
    dual_login, dual_uid, dual_tok = register_fn(client, "p0_dual_insider")
    must_ok(
        client.command(
            "merchant.member",
            {"merchantId": mx, "userId": dual_uid, "roles": ["CATALOG", "AFTERSALES"]},
            seller_x.token,
        ),
        "dual_bind_merchant",
    )
    must_ok(
        client.command(
            "platform.roles",
            {"userId": dual_uid, "roles": ["REVIEWER", "SUPPORT", "FINANCE"]},
            admin.token,
        ),
        "dual_bind_platform",
    )
    principals["dual_role_insider"] = hydrate_fn(
        client, "dual_role_insider", "双角色冲突内部人（商家X+平台审核/仲裁/财务）", dual_login, dual_uid, dual_tok
    )

    # 1b. 履约双角色内部人：商家 X 仅持 FULFILLMENT（无 MERCHANT_*_EDIT / MERCHANT_REFUND_REQUEST），同时持平台 REVIEWER + FINANCE
    # 用于命中 LISTING_SUSPEND 平台路径自审 (SELF_APPROVAL_FORBIDDEN) 与 REFUND_REQUEST 平台路径双人复核 (MAKER_CHECKER_REQUIRED)
    df_login, df_uid, df_tok = register_fn(client, "p0_dual_fulfill")
    must_ok(
        client.command("merchant.member", {"merchantId": mx, "userId": df_uid, "roles": ["FULFILLMENT"]}, seller_x.token),
        "dual_fulfill_bind_merchant",
    )
    must_ok(
        client.command("platform.roles", {"userId": df_uid, "roles": ["REVIEWER", "FINANCE"]}, admin.token),
        "dual_fulfill_bind_platform",
    )
    principals["dual_fulfillment_insider"] = hydrate_fn(
        client, "dual_fulfillment_insider", "履约双角色内部人（商家X履约+平台审核/财务）", df_login, df_uid, df_tok
    )

    # 1c. 非店主商家权限管理员（通过自定义角色持有 MERCHANT_STAFF_MANAGE + MERCHANT_INVENTORY_READ）
    # 用于命中 ROLE_BINDING 与 MERCHANT_MEMBER 非店主自绑守卫 (SELF_ROLE_BINDING_FORBIDDEN)
    custom_role_staff_mgr = must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "MERCHANT",
                "scopeId": mx,
                "code": f"P0_STAFFMGR_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0商家员工管理员",
                "permissions": ["merchant.staff.manage", "merchant.inventory.read"],
            },
            seller_x.token,
        ),
        "custom_role_staff_mgr",
    )
    custom_role_inv_subset = must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "MERCHANT",
                "scopeId": mx,
                "code": f"P0_INVSUB_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0库存只读子集角色",
                "permissions": ["merchant.inventory.read"],
            },
            seller_x.token,
        ),
        "custom_role_inv_subset",
    )
    sm_login, sm_uid, sm_tok = register_fn(client, "p0_mx_staff_mgr")
    must_ok(
        client.command(
            "role.binding",
            {"userId": sm_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": custom_role_staff_mgr["id"], "enabled": True},
            seller_x.token,
        ),
        "bind_mx_staff_mgr",
    )
    principals["merchant_x_staff_mgr"] = hydrate_fn(
        client, "merchant_x_staff_mgr", "商家X非店主员工管理员", sm_login, sm_uid, sm_tok
    )

    # 1c2. 商家 X 最小权限成员（仅持 MERCHANT_INVENTORY_READ，用于 pickupPoints / suppliers 等宽权限视图的非店主负向对照）
    inv_only_login, inv_only_uid, inv_only_tok = register_fn(client, "p0_mx_inv_only")
    must_ok(
        client.command(
            "role.binding",
            {"userId": inv_only_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": custom_role_inv_subset["id"], "enabled": True},
            seller_x.token,
        ),
        "bind_mx_inv_only",
    )
    principals["merchant_x_inv_only"] = hydrate_fn(
        client, "merchant_x_inv_only", "商家X最小库存只读成员", inv_only_login, inv_only_uid, inv_only_tok
    )

    # 1d. 仅供 MERCHANT_MEMBER 非店主正向管理测试的独立目标用户（无预设角色，避免影响任何活跃测试身份）
    mt_login, mt_uid, mt_tok = register_fn(client, "p0_mx_mem_target")
    principals["member_target_user"] = hydrate_fn(
        client, "member_target_user", "成员管理目标账号", mt_login, mt_uid, mt_tok
    )

    # 1e. 平台只读审计员（仅持 PLATFORM_AUDIT_READ，用于 audit 正向与 suppliers/outbox 平台分权负向对照）
    custom_role_audit = must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "PLATFORM",
                "scopeId": "",
                "code": f"P0_AUDIT_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0平台只读审计员角色",
                "permissions": ["platform.audit.read"],
            },
            admin.token,
        ),
        "custom_role_audit",
    )
    aud_login, aud_uid, aud_tok = register_fn(client, "p0_plat_auditor")
    must_ok(
        client.command(
            "role.binding",
            {"userId": aud_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": custom_role_audit["id"], "enabled": True},
            admin.token,
        ),
        "bind_plat_auditor",
    )
    principals["platform_auditor"] = hydrate_fn(
        client, "platform_auditor", "平台只读审计员（仅PLATFORM_AUDIT_READ）", aud_login, aud_uid, aud_tok
    )

    # 1f. 多商家权限撤销复核账号（同时持有商家 X 与商家 Y 的 CATALOG 角色，撤销商家 X 后仍保留商家 Y 权限以穿透 preCheckAuthority 直抵 verifyCommittedAuthority）
    mm_login, mm_uid, mm_tok = register_fn(client, "p0_multi_mer_rev")
    must_ok(
        client.command("merchant.member", {"merchantId": mx, "userId": mm_uid, "roles": ["CATALOG"]}, seller_x.token),
        "mm_bind_mx",
    )
    must_ok(
        client.command("merchant.member", {"merchantId": my, "userId": mm_uid, "roles": ["CATALOG"]}, seller_y.token),
        "mm_bind_my",
    )
    principals["multi_merchant_revokable"] = hydrate_fn(
        client, "multi_merchant_revokable", "多商家撤销回执复核账号（商家X+商家Y CATALOG）", mm_login, mm_uid, mm_tok
    )

    # 1g. 单场景清仓隔离自定义角色账号（拆解预设角色捆绑，验证 CLEARANCE vs WHOLESALE 6 处分场景守卫）
    custom_role_mx_clr_only = must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "MERCHANT",
                "scopeId": mx,
                "code": f"P0_MXCLR_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0商家清仓单场景编辑角色",
                "permissions": ["merchant.clearance.edit"],
            },
            seller_x.token,
        ),
        "custom_role_mx_clr_only",
    )
    mx_clr_login, mx_clr_uid, mx_clr_tok = register_fn(client, "p0_mx_clr_only")
    must_ok(
        client.command(
            "role.binding",
            {"userId": mx_clr_uid, "scopeType": "MERCHANT", "scopeId": mx, "roleId": custom_role_mx_clr_only["id"], "enabled": True},
            seller_x.token,
        ),
        "bind_mx_clr_only",
    )
    principals["merchant_x_clearance_only"] = hydrate_fn(
        client, "merchant_x_clearance_only", "商家X单场景清仓编辑成员（仅MERCHANT_CLEARANCE_EDIT）", mx_clr_login, mx_clr_uid, mx_clr_tok
    )

    custom_role_plat_clr_only = must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "PLATFORM",
                "scopeId": "",
                "code": f"P0_PLCLR_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0平台清仓单场景审核角色",
                "permissions": ["platform.clearance.review"],
            },
            admin.token,
        ),
        "custom_role_plat_clr_only",
    )
    pl_clr_login, pl_clr_uid, pl_clr_tok = register_fn(client, "p0_plat_clr_only")
    must_ok(
        client.command(
            "role.binding",
            {"userId": pl_clr_uid, "scopeType": "PLATFORM", "scopeId": "", "roleId": custom_role_plat_clr_only["id"], "enabled": True},
            admin.token,
        ),
        "bind_plat_clr_only",
    )
    principals["platform_clearance_only"] = hydrate_fn(
        client, "platform_clearance_only", "平台单场景清仓审核员（仅PLATFORM_CLEARANCE_REVIEW）", pl_clr_login, pl_clr_uid, pl_clr_tok
    )

    # 1h. 平台证据回执撤销复核账号（初始持 FINANCE + SUPPORT，用于验证 AuthMode.EVIDENCE 的 verifyEvidenceAuthority 拦截）
    ev_rev_login, ev_rev_uid, ev_rev_tok = register_fn(client, "p0_plat_ev_rev")
    must_ok(
        client.command("platform.roles", {"userId": ev_rev_uid, "roles": ["FINANCE", "SUPPORT"]}, admin.token),
        "ev_rev_bind_platform",
    )
    principals["platform_ev_revokable"] = hydrate_fn(
        client, "platform_ev_revokable", "平台证据回执撤销复核账号（FINANCE+SUPPORT）", ev_rev_login, ev_rev_uid, ev_rev_tok
    )

    # 1i. 拆解预置角色捆绑：5 个最小只读/单权自定义角色身份（隔离只读权限与高敏资金/仲裁/售后/发货/自提写权限）
    def _create_single_perm_actor(
        scope_type: str,
        scope_id: str,
        code_prefix: str,
        role_name: str,
        perm: str,
        actor_key: str,
        actor_label: str,
        creator_token: str,
    ) -> None:
        rdef = must_ok(
            client.command(
                "role.create",
                {
                    "scopeType": scope_type,
                    "scopeId": scope_id,
                    "code": f"{code_prefix}_{uuid.uuid4().hex[:6].upper()}",
                    "name": role_name,
                    "permissions": [perm],
                },
                creator_token,
            ),
            f"create_{actor_key}_role",
        )
        u_login, u_id, u_tok = register_fn(client, f"p0_{actor_key}")
        must_ok(
            client.command(
                "role.binding",
                {"userId": u_id, "scopeType": scope_type, "scopeId": scope_id, "roleId": rdef["id"], "enabled": True},
                creator_token,
            ),
            f"bind_{actor_key}",
        )
        principals[actor_key] = hydrate_fn(client, actor_key, actor_label, u_login, u_id, u_tok)

    _create_single_perm_actor(
        "PLATFORM", "", "P0_PLRECON", "阶段0平台对账只读角色", "platform.reconciliation.read",
        "platform_recon_only", "平台对账只读员（仅PLATFORM_RECONCILIATION_READ）", admin.token,
    )
    _create_single_perm_actor(
        "PLATFORM", "", "P0_PLORDRD", "阶段0平台订单只读角色", "platform.order.read",
        "platform_order_read_only", "平台订单只读员（仅PLATFORM_ORDER_READ）", admin.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXASRD", "阶段0商家售后只读角色", "merchant.aftersales.read",
        "merchant_x_aftersales_read_only", "商家X售后只读成员（仅MERCHANT_AFTERSALES_READ）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXORDRD", "阶段0商家订单只读角色", "merchant.order.read",
        "merchant_x_order_read_only", "商家X订单只读成员（仅MERCHANT_ORDER_READ）", seller_x.token,
    )
    _create_single_perm_actor(
        "PLATFORM", "", "P0_PLMREV", "阶段0平台仅商家审核角色", "platform.merchant.review",
        "platform_merchant_review_only", "平台仅商家审核员（仅PLATFORM_MERCHANT_REVIEW）", admin.token,
    )
    _create_single_perm_actor(
        "PLATFORM", "", "P0_PLWHREV", "阶段0平台仅批发审核角色", "platform.wholesale.review",
        "platform_wholesale_only", "平台单场景批发审核员（仅PLATFORM_WHOLESALE_REVIEW）", admin.token,
    )
    _create_single_perm_actor(
        "PLATFORM", "", "P0_PLCAT", "阶段0平台仅类目目录角色", "platform.catalog.manage",
        "platform_catalog_only", "平台仅类目目录管理员（仅PLATFORM_CATALOG_MANAGE）", admin.token,
    )
    _create_single_perm_actor(
        "PLATFORM", "", "P0_PLRLMGR", "阶段0平台角色管理只读角色", "platform.role.manage",
        "platform_role_mgr", "平台角色管理只读员（非ADMIN，仅PLATFORM_ROLE_MANAGE）", admin.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXCLCR", "阶段0商家仅新建清仓角色", "merchant.clearance.create",
        "merchant_x_clearance_create_only", "商家X仅新建清仓成员（仅MERCHANT_CLEARANCE_CREATE）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXWHCR", "阶段0商家仅新建批发角色", "merchant.wholesale.create",
        "merchant_x_wholesale_create_only", "商家X仅新建批发成员（仅MERCHANT_WHOLESALE_CREATE）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXWHED", "阶段0商家仅编辑批发角色", "merchant.wholesale.edit",
        "merchant_x_wholesale_edit_only", "商家X仅编辑批发成员（仅MERCHANT_WHOLESALE_EDIT）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXINVADJ", "阶段0商家仅库存调整角色", "merchant.inventory.adjust",
        "merchant_x_inv_adjust_only", "商家X仅库存调整成员（仅MERCHANT_INVENTORY_ADJUST）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXQTRD", "阶段0商家仅报价只读角色", "merchant.quote.read",
        "merchant_x_quote_read_only", "商家X仅报价只读成员（仅MERCHANT_QUOTE_READ）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXSHOPED", "阶段0商家仅店铺编辑角色", "merchant.shop.edit",
        "merchant_x_shop_edit_only", "商家X仅店铺编辑成员（仅MERCHANT_SHOP_EDIT）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXASREV", "阶段0商家仅售后审核角色", "merchant.aftersales.review",
        "merchant_x_as_review_only", "商家X仅售后审核成员（仅MERCHANT_AFTERSALES_REVIEW）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXSHIP", "阶段0商家仅发货角色", "merchant.order.ship",
        "merchant_x_ship_only", "商家X仅发货成员（仅MERCHANT_ORDER_SHIP）", seller_x.token,
    )

    _create_single_perm_actor(
        "PLATFORM", "", "P0_PLPAYV", "阶段0平台仅支付核验角色", "platform.payment.verify",
        "platform_payment_verify_only", "平台仅支付核验员（仅PLATFORM_PAYMENT_VERIFY）", admin.token,
    )
    _create_single_perm_actor(
        "PLATFORM", "", "P0_PLASDC", "阶段0平台仅售后仲裁角色", "platform.aftersales.decide",
        "platform_aftersales_decide_only", "平台仅售后仲裁员（仅PLATFORM_AFTERSALES_DECIDE）", admin.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXQTRP", "阶段0商家仅报价回复角色", "merchant.quote.reply",
        "merchant_x_quote_reply_only", "商家X仅报价回复成员（仅MERCHANT_QUOTE_REPLY）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXPKUP", "阶段0商家仅自提核销角色", "merchant.pickup.verify",
        "merchant_x_pickup_verify_only", "商家X仅自提核销成员（仅MERCHANT_PICKUP_VERIFY）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXREFR", "阶段0商家仅发起退款角色", "merchant.refund.request",
        "merchant_x_refund_request_only", "商家X仅发起退款成员（仅MERCHANT_REFUND_REQUEST）", seller_x.token,
    )
    _create_single_perm_actor(
        "MERCHANT", mx, "P0_MXSTAF", "阶段0商家仅员工管理角色", "merchant.staff.manage",
        "merchant_x_staff_only", "商家X仅员工管理成员（仅MERCHANT_STAFF_MANAGE）", seller_x.token,
    )
    custom_role_staff_subset = must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "MERCHANT",
                "scopeId": mx,
                "code": f"P0_STAFSUB_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0商家纯员工管理子集角色",
                "permissions": ["merchant.staff.manage"],
            },
            seller_x.token,
        ),
        "custom_role_staff_subset",
    )

    # 1j. 混淆代理人、跨商家角色绑定/自提点/供应商与未关联售后/发票证据夹具
    buyer_b_pay_ev = upload_ev_fn(client, principals["buyer_b"].token, "PAYMENT")
    buyer_b_as_ev = upload_ev_fn(client, principals["buyer_b"].token, "AFTERSALES")
    my_prod_img = upload_ev_fn(client, seller_y.token, "PRODUCT")
    clr_cr_prod_img = upload_ev_fn(client, principals["merchant_x_clearance_create_only"].token, "PRODUCT")
    clr_ed_prod_img = upload_ev_fn(client, principals["merchant_x_clearance_only"].token, "PRODUCT")
    wh_cr_prod_img = upload_ev_fn(client, principals["merchant_x_wholesale_create_only"].token, "PRODUCT")
    wh_ed_prod_img = upload_ev_fn(client, principals["merchant_x_wholesale_edit_only"].token, "PRODUCT")
    shop_edit_prod_img = upload_ev_fn(client, principals["merchant_x_shop_edit_only"].token, "PRODUCT")
    pv_issue_pdf = upload_ev_fn(client, principals["platform_payment_verify_only"].token, "INVOICE", is_pdf=True)
    pv_red_pdf = upload_ev_fn(client, principals["platform_payment_verify_only"].token, "INVOICE", is_pdf=True)
    unlinked_inv_pdf = upload_ev_fn(client, finance.token, "INVOICE", is_pdf=True)
    buyer_a_unlinked_as_ev = upload_ev_fn(client, buyer_a.token, "AFTERSALES")
    supplier_y = must_ok(
        client.command(
            "supplier.create",
            {
                "merchantId": my,
                "name": "阶段0商家Y代发供应商",
                "contactName": "商家Y厂长",
                "contactPhone": "13900007788",
                "note": "供修订挂牌跨商家代发供应商混淆代理人验证",
            },
            seller_y.token,
        ),
        "supplier_y",
    )
    custom_role_my = must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "MERCHANT",
                "scopeId": my,
                "code": f"P0_MYROLE_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0商家Y自定义角色",
                "permissions": ["merchant.inventory.read"],
            },
            seller_y.token,
        ),
        "custom_role_my",
    )
    my_pps = must_ok(
        client.query("pickupPoints", seller_y.token, scope="merchant", merchant_id=my),
        "my_pps",
    )["items"]
    active_my_pp = next((pp for pp in my_pps if pp.get("enabled")), None)
    if not active_my_pp:
        active_my_pp = must_ok(
            client.command(
                "merchant.pickupPointCreate",
                {
                    "merchantId": my,
                    "name": "阶段0商家Y测试自提点",
                    "address": "宁波市鄞州区源头厂自提仓1号",
                    "contactPhone": "0574-88886666",
                    "businessHours": "09:00-18:00",
                },
                seller_y.token,
            ),
            "create_pickup_point_y",
        )
    pickup_point_y_id = active_my_pp["id"]

    # 2. 双人复核核心场景 A：同一财务 platform_finance 发起 refund.request 后自核 refund.confirm & /api/wechat/refund
    as_ev = ids["buyer_a_as_ev"]
    ord_mc_test, _ = place_paid_fn(client, buyer_a.token, offer_id, 2, "TEST", delivery_a, finance.token)
    as_mc_test = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_mc_test["id"],
                "type": "REFUND_ONLY",
                "quantities": {ord_mc_test["lines"][0]["lineId"]: 2},
                "includeFreight": False,
                "reason": "财务自发自核TEST退款双人复核测试",
                "evidenceIds": [as_ev],
            },
            buyer_a.token,
        ),
        "as_mc_test",
    )
    must_ok(
        client.command("aftersales.review", {"afterSalesId": as_mc_test["id"], "approve": True, "reason": "同意"}, seller_x.token),
        "as_mc_test_approve",
    )
    # 关键：由 platform_finance 发起退款，使 requestedBy == platform_finance.userId
    refund_mc_test = must_ok(
        client.command("refund.request", {"afterSalesId": as_mc_test["id"]}, finance.token),
        "refund_mc_test_by_fin1",
    )

    ord_mc_wx, _ = place_paid_fn(client, buyer_a.token, offer_id, 2, "WECHAT", delivery_a)
    as_mc_wx = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_mc_wx["id"],
                "type": "REFUND_ONLY",
                "quantities": {ord_mc_wx["lines"][0]["lineId"]: 2},
                "includeFreight": False,
                "reason": "财务自发自核WECHAT退款双人复核测试",
                "evidenceIds": [as_ev],
            },
            buyer_a.token,
        ),
        "as_mc_wx",
    )
    must_ok(
        client.command("aftersales.review", {"afterSalesId": as_mc_wx["id"], "approve": True, "reason": "同意"}, seller_x.token),
        "as_mc_wx_approve",
    )
    refund_mc_wx = must_ok(
        client.command("refund.request", {"afterSalesId": as_mc_wx["id"]}, finance.token),
        "refund_mc_wx_by_fin1",
    )

    # 3. 双人复核场景 B：platform_finance 以买家身份下单 -> 自核支付/水单/认领/关单/发票（命中 MAKER_CHECKER_REQUIRED）
    fin_delivery = {
        "method": "SHIP",
        "receiver": "财务自购测试人",
        "phone": "13700001111",
        "address": "杭州市测试双人复核路1号",
    }
    fin_pay_ev = upload_ev_fn(client, finance.token, "PAYMENT")
    fin_inv_prof = must_ok(
        client.command(
            "invoice.profileSave",
            {"invoiceType": "NORMAL", "buyerKind": "PERSONAL", "title": "财务自购抬头", "email": "finself@example.com"},
            finance.token,
        ),
        "fin_inv_prof",
    )

    # 3a. TEST 待核支付单（财务本人买 -> 财务本人 testConfirm 必报 MAKER_CHECKER_REQUIRED）
    q_ft = must_ok(
        client.command("checkout.preview", {"selections": [{"listingId": offer_id, "quantity": 2, "quotationId": ""}], "delivery": fin_delivery}, finance.token),
        "q_ft",
    )
    ord_fin_test = must_ok(client.command("order.place", {"checkoutQuoteId": q_ft["id"]}, finance.token), "ord_fin_test")
    pay_fin_test = must_ok(client.command("payment.create", {"orderId": ord_fin_test["id"], "channel": "TEST"}, finance.token), "pay_fin_test")

    # 3b. BANK 水单（财务本人买 -> 财务本人 verifyBank 必报 MAKER_CHECKER_REQUIRED）
    q_fb = must_ok(
        client.command("checkout.preview", {"selections": [{"listingId": offer_id, "quantity": 2, "quotationId": ""}], "delivery": fin_delivery}, finance.token),
        "q_fb",
    )
    ord_fin_bank = must_ok(client.command("order.place", {"checkoutQuoteId": q_fb["id"]}, finance.token), "ord_fin_bank")
    pay_fin_bank = must_ok(client.command("payment.create", {"orderId": ord_fin_bank["id"], "channel": "BANK"}, finance.token), "pay_fin_bank")
    voucher_fin_bank = must_ok(
        client.command("payment.voucher", {"paymentId": pay_fin_bank["id"], "evidenceIds": [fin_pay_ev], "payerNote": "财务自购水单"}, finance.token),
        "voucher_fin_bank",
    )

    # 3c. 财务本人买并由 finance2 核实入账 -> 财务本人申请开票 -> 财务本人 issue/reject 必报 MAKER_CHECKER_REQUIRED
    ord_fin_inv, _ = place_paid_fn(client, finance.token, offer_id, 2, "TEST", fin_delivery, finance2.token)
    inv_fin_self = must_ok(
        client.command("invoice.request", {"orderId": ord_fin_inv["id"], "profileId": fin_inv_prof["id"]}, finance.token),
        "inv_fin_self",
    )

    # 3d. 财务本人买单并由商家 X 审核与发起退款（owner==finance, requester==seller_x -> 独立验证 owner 维度双人复核）
    fin_as_ev = upload_ev_fn(client, finance.token, "AFTERSALES")
    ord_fin_ref_test, _ = place_paid_fn(client, finance.token, offer_id, 4, "TEST", fin_delivery, finance2.token)
    fin_ref_line = ord_fin_ref_test["lines"][0]["lineId"]
    as_fin_self_approved = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_fin_ref_test["id"],
                "type": "REFUND_ONLY",
                "quantities": {fin_ref_line: 2},
                "includeFreight": False,
                "reason": "财务自购售后供平台退款发起owner维隔离验证",
                "evidenceIds": [fin_as_ev],
            },
            finance.token,
        ),
        "as_fin_self_approved_open",
    )
    must_ok(
        client.command("aftersales.review", {"afterSalesId": as_fin_self_approved["id"], "approve": True, "reason": "同意"}, seller_x.token),
        "as_fin_self_approved_review",
    )
    as_fin_self_for_ref = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_fin_ref_test["id"],
                "type": "REFUND_ONLY",
                "quantities": {fin_ref_line: 2},
                "includeFreight": False,
                "reason": "财务自购退款供confirm/cancel owner维隔离验证",
                "evidenceIds": [fin_as_ev],
            },
            finance.token,
        ),
        "as_fin_self_for_ref_open",
    )
    must_ok(
        client.command("aftersales.review", {"afterSalesId": as_fin_self_for_ref["id"], "approve": True, "reason": "同意"}, seller_x.token),
        "as_fin_self_for_ref_review",
    )
    refund_fin_self_test = must_ok(
        client.command("refund.request", {"afterSalesId": as_fin_self_for_ref["id"]}, seller_x.token),
        "refund_fin_self_test_by_seller",
    )

    # 3e. 财务本人微信下单并由商家 X 发起退款（owner==finance, requester==seller_x -> 独立验证 WECHAT_REFUND / ABNORMAL_RESOLVE 的 owner 维）
    ord_fin_ref_wx, _ = place_paid_fn(client, finance.token, offer_id, 2, "WECHAT", fin_delivery)
    as_fin_self_wx = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_fin_ref_wx["id"],
                "type": "REFUND_ONLY",
                "quantities": {ord_fin_ref_wx["lines"][0]["lineId"]: 2},
                "includeFreight": False,
                "reason": "财务自购微信退款供owner维隔离验证",
                "evidenceIds": [fin_as_ev],
            },
            finance.token,
        ),
        "as_fin_self_wx_open",
    )
    must_ok(
        client.command("aftersales.review", {"afterSalesId": as_fin_self_wx["id"], "approve": True, "reason": "同意"}, seller_x.token),
        "as_fin_self_wx_review",
    )
    refund_fin_self_wx = must_ok(
        client.command("refund.request", {"afterSalesId": as_fin_self_wx["id"]}, seller_x.token),
        "refund_fin_self_wx_by_seller",
    )

    # 3f. 平台客服(platform_support)自购独立商品订单/发货单/争议售后（使用独立 offer_sup_self 避免触发 inventory_x_id 的独立盘点人拦截）
    offer_sup_self = must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": mx,
                "spuId": f"spu-p0-ss-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-SS-{uuid.uuid4().hex[:6]}",
                "title": "阶段0客服自购隔离测试品",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 1,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 600}],
                "mixedGroupId": "",
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 0,
                "description": "仅供客服自仲owner维度隔离测试",
                "images": [ids["mx_prod_img"]],
                "stock": 20,
            },
            seller_x.token,
        ),
        "offer_sup_self",
    )
    must_ok(
        client.command(
            "listing.review",
            {"listingId": offer_sup_self["id"], "expectedContentVersion": offer_sup_self["version"], "approve": True, "reason": "通过"},
            reviewer.token,
        ),
        "approve_offer_sup_self",
    )
    sup_delivery = {
        "method": "SHIP",
        "receiver": "客服自购测试人",
        "phone": "13700002222",
        "address": "杭州市测试自仲隔离路2号",
    }
    sup_as_ev = upload_ev_fn(client, support.token, "AFTERSALES")
    ord_sup_self, _ = place_paid_fn(client, support.token, offer_sup_self["id"], 4, "TEST", sup_delivery, finance.token)
    sup_self_line = ord_sup_self["lines"][0]["lineId"]
    ship_sup_self = must_ok(
        client.command(
            "shipment.create",
            {
                "orderId": ord_sup_self["id"],
                "quantities": {sup_self_line: 2},
                "carrier": "顺丰",
                "carrierCode": "SF",
                "trackingNo": f"SF-SUPSELF-{uuid.uuid4().hex[:6]}",
                "pickupLocation": "",
                "pickupExpiresAt": None,
            },
            fulfillment_x.token,
        ),
        "ship_sup_self",
    )
    as_sup_self_disputed = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_sup_self["id"],
                "type": "REFUND_ONLY",
                "quantities": {sup_self_line: 2},
                "includeFreight": False,
                "reason": "客服自购争议售后供owner维自仲隔离验证",
                "evidenceIds": [sup_as_ev],
            },
            support.token,
        ),
        "as_sup_self_open",
    )
    must_ok(
        client.command("aftersales.review", {"afterSalesId": as_sup_self_disputed["id"], "approve": False, "reason": "商家驳回以进入平台争议态"}, seller_x.token),
        "as_sup_self_reject",
    )
    must_ok(
        client.command("aftersales.dispute", {"afterSalesId": as_sup_self_disputed["id"], "reason": "发起争议供owner自仲验证"}, support.token),
        "as_sup_self_dispute",
    )

    # 4. 商家自审隔离场景 C：商家 X 店主本人下单/询盘 -> 本人审核售后、退货验货、申请退款或报价（命中 SELF_APPROVAL_FORBIDDEN）
    quote_mx_self = must_ok(
        client.command("quotation.request", {"lotId": lot_id, "quantity": 1, "message": "店主自购询盘防自审"}, seller_x.token),
        "quote_mx_self",
    )
    mx_as_ev = upload_ev_fn(client, seller_x.token, "AFTERSALES")
    ord_mx_self, _ = place_paid_fn(client, seller_x.token, offer_id, 4, "TEST", fin_delivery, finance.token)
    as_mx_self = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_mx_self["id"],
                "type": "REFUND_ONLY",
                "quantities": {ord_mx_self["lines"][0]["lineId"]: 2},
                "includeFreight": False,
                "reason": "店主本人申请售后防自审",
                "evidenceIds": [mx_as_ev],
            },
            seller_x.token,
        ),
        "as_mx_self",
    )
    # 4b. 店主自购售后由商家其他售后人员（dual_role_insider）审核通过 -> 供 REFUND_REQUEST 商家分支命中 SELF_APPROVAL_FORBIDDEN
    as_mx_self_approved = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_mx_self["id"],
                "type": "REFUND_ONLY",
                "quantities": {ord_mx_self["lines"][0]["lineId"]: 2},
                "includeFreight": False,
                "reason": "店主本人售后待发起退款防自审",
                "evidenceIds": [mx_as_ev],
            },
            seller_x.token,
        ),
        "as_mx_self_approved_open",
    )
    must_ok(
        client.command(
            "aftersales.review",
            {"afterSalesId": as_mx_self_approved["id"], "approve": True, "reason": "独立商家售后审核通过"},
            dual_tok,
        ),
        "as_mx_self_approved_review",
    )
    # 4c. 店主自购退货在途单 -> 供 AFTERSALES_INSPECT 命中 SELF_APPROVAL_FORBIDDEN
    ord_mx_ret, _ = place_paid_fn(client, seller_x.token, offer_id, 2, "TEST", fin_delivery, finance.token)
    mx_ret_line = ord_mx_ret["lines"][0]["lineId"]
    ship_mx_ret = must_ok(
        client.command(
            "shipment.create",
            {
                "orderId": ord_mx_ret["id"],
                "quantities": {mx_ret_line: 2},
                "carrier": "顺丰",
                "carrierCode": "SF",
                "trackingNo": f"SF-MXRET-{uuid.uuid4().hex[:6]}",
                "pickupLocation": "",
                "pickupExpiresAt": None,
            },
            fulfillment_x.token,
        ),
        "ship_mx_ret",
    )
    must_ok(
        client.command("shipment.receive", {"shipmentId": ship_mx_ret["id"], "cumulative": {mx_ret_line: 2}}, seller_x.token),
        "recv_mx_ret",
    )
    as_ret_mx_self = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_mx_ret["id"],
                "type": "RETURN_REFUND",
                "quantities": {mx_ret_line: 2},
                "includeFreight": False,
                "reason": "店主本人退货防自验",
                "evidenceIds": [mx_as_ev],
            },
            seller_x.token,
        ),
        "as_ret_mx_self_open",
    )
    must_ok(
        client.command(
            "aftersales.review",
            {"afterSalesId": as_ret_mx_self["id"], "approve": True, "reason": "独立售后人员同意退货"},
            dual_tok,
        ),
        "as_ret_mx_self_approve",
    )
    must_ok(
        client.command(
            "aftersales.return",
            {"afterSalesId": as_ret_mx_self["id"], "carrier": "圆通", "trackingNo": "YTO-MXRET-001"},
            seller_x.token,
        ),
        "as_ret_mx_self_ship",
    )
    # 4d. 供 REFUND_REQUEST.branches.platform_request 专用的已审批售后单 + dual_role_insider 专属红票 PDF
    ord_plat_ref, _ = place_paid_fn(client, buyer_a.token, offer_id, 2, "TEST", delivery_a, finance.token)
    as_for_plat_ref_req = must_ok(
        client.command(
            "aftersales.open",
            {
                "orderId": ord_plat_ref["id"],
                "type": "REFUND_ONLY",
                "quantities": {ord_plat_ref["lines"][0]["lineId"]: 2},
                "includeFreight": False,
                "reason": "平台路径发起退款分支验证",
                "evidenceIds": [as_ev],
            },
            buyer_a.token,
        ),
        "as_for_plat_ref_req_open",
    )
    must_ok(
        client.command("aftersales.review", {"afterSalesId": as_for_plat_ref_req["id"], "approve": True, "reason": "同意"}, seller_x.token),
        "as_for_plat_ref_req_approve",
    )
    dual_red_pdf = upload_ev_fn(client, dual_tok, "INVOICE", is_pdf=True)
    plat_wh_receipt_ev = upload_ev_fn(client, support.token, "WAREHOUSE_RECEIPT", is_pdf=True)
    cat_prod_img = upload_ev_fn(client, catalog_x.token, "PRODUCT")

    # 5. 多分支子场景夹具：
    # 5a. 平台作用域自定义角色与平台角色绑定（供 ROLE_CREATE / ROLE_UPDATE / ROLE_BINDING 的 PLATFORM 分支及单查样本）
    custom_role_plat = must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "PLATFORM",
                "scopeId": "",
                "code": f"P0_PLAT_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0平台自定义只读岗",
                "permissions": ["platform.order.read"],
            },
            admin.token,
        ),
        "custom_role_plat",
    )
    # 绑定给已具备 platform.order.read 的 platform_support，不改变其权限集且产出平台作用域 RoleBinding 样本
    custom_binding_plat = must_ok(
        client.command(
            "role.binding",
            {"userId": support.user_id, "scopeType": "PLATFORM", "scopeId": "", "roleId": custom_role_plat["id"], "enabled": True},
            admin.token,
        ),
        "custom_binding_plat",
    )

    # 5a2. 平台清仓下架样本（供 LISTING_SUSPEND.clearance 平台 PLATFORM_CATALOG_MANAGE 正向分支）
    lot_plat_suspend = must_ok(
        client.command(
            "clearance.create",
            {
                "merchantId": mx,
                "title": "阶段0平台清仓下架分支测试品",
                "category": "EQUIPMENT",
                "saleMode": "PIECE",
                "assets": [{"assetRef": f"P0-LPS-{uuid.uuid4().hex[:6]}", "name": "工作台", "quantity": 2, "unit": "台"}],
                "priceCents": 12000,
                "negotiable": False,
                "disclosure": {
                    "condition": "USED_EQUIPMENT",
                    "defects": "仅用于平台下架测试",
                    "manufactureYear": 2024,
                    "publicLocation": "杭州",
                    "images": [ids["mx_prod_img"]],
                    "handoverTerms": "现场清点",
                    "afterSalesTerms": "仅测试",
                    "policyVersion": "p0-1",
                },
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 500,
                "expiresAt": future_iso_fn(72),
            },
            seller_x.token,
        ),
        "lot_plat_suspend",
    )
    must_ok(
        client.command(
            "listing.review",
            {"listingId": lot_plat_suspend["id"], "expectedContentVersion": lot_plat_suspend["version"], "approve": True, "reason": "通过"},
            reviewer.token,
        ),
        "approve_lot_plat_suspend",
    )

    # 5a3. 平台微信关单样本（供 WECHAT_CLOSE 平台 PLATFORM_PAYMENT_VERIFY 正向分支）
    q_wx_plat_close = must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_id, "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "q_wx_plat_close",
    )
    ord_wx_plat_close = must_ok(
        client.command("order.place", {"checkoutQuoteId": q_wx_plat_close["id"]}, buyer_a.token),
        "ord_wx_plat_close",
    )
    pay_wx_plat_closing = must_ok(
        client.command("payment.create", {"orderId": ord_wx_plat_close["id"], "channel": "WECHAT"}, buyer_a.token),
        "pay_wx_plat_closing",
    )
    must_ok(
        client.request("POST", "/api/wechat/prepay", {"paymentId": pay_wx_plat_closing["id"]}, token=buyer_a.token),
        "prepay_wx_plat_closing",
    )
    must_ok(
        client.command("order.cancel", {"orderId": ord_wx_plat_close["id"]}, buyer_a.token),
        "cancel_wx_plat_closing",
    )

    # 5b. 额外已发布商品（供 LISTING_SUSPEND 平台 PLATFORM_CATALOG_MANAGE 分支）
    offer_plat_suspend = must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": mx,
                "spuId": f"spu-p0-ps-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-PS-{uuid.uuid4().hex[:6]}",
                "title": "阶段0平台下架分支测试品",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 1,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 800}],
                "mixedGroupId": "",
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 0,
                "description": "平台下架测试",
                "images": [ids["mx_prod_img"]],
                "stock": 20,
            },
            seller_x.token,
        ),
        "offer_plat_suspend",
    )
    must_ok(
        client.command(
            "listing.review",
            {"listingId": offer_plat_suspend["id"], "expectedContentVersion": offer_plat_suspend["version"], "approve": True, "reason": "通过"},
            reviewer.token,
        ),
        "approve_offer_plat_suspend",
    )

    # 5b2. 待审核批发商品（供 LISTING_REVIEW.branches.wholesale）与已下架批发商品（供 LISTING_RESUBMIT.branches.wholesale）
    offer_pending_wh = must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": mx,
                "spuId": f"spu-p0-pw-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-PW-{uuid.uuid4().hex[:6]}",
                "title": "阶段0待审批发商品分支测试",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 1,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 820}],
                "mixedGroupId": "",
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 0,
                "description": "批发审核分支测试",
                "images": [ids["mx_prod_img"]],
                "stock": 20,
            },
            seller_x.token,
        ),
        "offer_pending_wh",
    )
    offer_suspended_resubmit = must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": mx,
                "spuId": f"spu-p0-rs-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-RS-{uuid.uuid4().hex[:6]}",
                "title": "阶段0已下架批发重提分支测试",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 1,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 860}],
                "mixedGroupId": "",
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 0,
                "description": "批发重提分支测试",
                "images": [ids["mx_prod_img"]],
                "stock": 20,
            },
            seller_x.token,
        ),
        "offer_suspended_resubmit",
    )
    must_ok(
        client.command(
            "listing.review",
            {"listingId": offer_suspended_resubmit["id"], "expectedContentVersion": offer_suspended_resubmit["version"], "approve": True, "reason": "通过"},
            reviewer.token,
        ),
        "approve_offer_suspended_resubmit",
    )
    must_ok(
        client.command(
            "listing.suspend",
            {"listingId": offer_suspended_resubmit["id"], "reason": "构造已下架批发商品供重提分支验证"},
            seller_x.token,
        ),
        "suspend_offer_suspended_resubmit",
    )

    # 5b3. 额外已发布批发品（供 LISTING_SUSPEND.wholesale 非店主商品成员正向分支），以及商家侧取消预约/撤回询盘夹具
    offer_mer_suspend = must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": mx,
                "spuId": f"spu-p0-ms-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-MS-{uuid.uuid4().hex[:6]}",
                "title": "阶段0商家商品成员下架测试品",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 1,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 880}],
                "mixedGroupId": "",
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 0,
                "description": "商家非店主下架测试",
                "images": [ids["mx_prod_img"]],
                "stock": 20,
            },
            seller_x.token,
        ),
        "offer_mer_suspend",
    )
    must_ok(
        client.command(
            "listing.review",
            {"listingId": offer_mer_suspend["id"], "expectedContentVersion": offer_mer_suspend["version"], "approve": True, "reason": "通过"},
            reviewer.token,
        ),
        "approve_offer_mer_suspend",
    )
    apt_reply_clr = must_ok(
        client.command(
            "appointment.request",
            {"lotId": lot_id, "requestedAt": future_iso_fn(38), "message": "供商家清仓编辑单权回复预约验证"},
            buyer_a.token,
        ),
        "apt_reply_clr",
    )
    apt_mer_cancel = must_ok(
        client.command(
            "appointment.request",
            {"lotId": lot_id, "requestedAt": future_iso_fn(40), "message": "供商家报价回复单权取消预约验证"},
            buyer_a.token,
        ),
        "apt_mer_cancel",
    )
    apt_mer_cancel_clr = must_ok(
        client.command(
            "appointment.request",
            {"lotId": lot_id, "requestedAt": future_iso_fn(42), "message": "供商家清仓编辑单权取消预约验证"},
            buyer_a.token,
        ),
        "apt_mer_cancel_clr",
    )
    quote_mer_withdraw = must_ok(
        client.command(
            "quotation.request",
            {"lotId": lot_id, "quantity": 1, "message": "供商家非店主商品成员撤回询盘验证"},
            buyer_a.token,
        ),
        "quote_mer_withdraw",
    )

    # 5c. 供应商 A 代发单与已发包裹（供 ISSUE_WAYBILL 供应商分支、SHIPMENT_CORRECT_TRACKING 供应商分支与 shipments scope=supplier）
    offer_drop_a = must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": mx,
                "spuId": f"spu-p0-da-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-DA-{uuid.uuid4().hex[:6]}",
                "title": "阶段0供应商A代发测试品",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 1,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 1500}],
                "mixedGroupId": "",
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 0,
                "description": "代发A测试",
                "images": [ids["mx_prod_img"]],
                "stock": 30,
                "fulfillmentMode": "SUPPLIER_DROPSHIP",
                "supplierId": ids["supplier_x_id"],
                "supplierSkuCode": "SUP-A-SKU-1",
                "supplierCostCents": 900,
            },
            seller_x.token,
        ),
        "offer_drop_a",
    )
    must_ok(
        client.command(
            "listing.review",
            {"listingId": offer_drop_a["id"], "expectedContentVersion": offer_drop_a["version"], "approve": True, "reason": "通过"},
            reviewer.token,
        ),
        "approve_drop_a",
    )
    ord_drop_a, _ = place_paid_fn(client, buyer_a.token, offer_drop_a["id"], 2, "TEST", delivery_a, finance.token)
    disp_a_rows = must_ok(
        client.query("dispatches", supplier_a.token, scope="supplier", supplier_id=ids["supplier_x_id"]),
        "disp_a_rows",
    )["items"]
    disp_a_extra = next(d for d in disp_a_rows if d["orderId"] == ord_drop_a["id"])
    ship_drop_a = must_ok(
        client.command(
            "dispatch.ship",
            {
                "dispatchId": disp_a_extra["id"],
                "quantities": {ord_drop_a["lines"][0]["lineId"]: 1},
                "carrier": "顺丰",
                "carrierCode": "SF",
                "trackingNo": f"SF-DROPA-{uuid.uuid4().hex[:6]}",
            },
            supplier_a.token,
        ),
        "ship_drop_a_partial",
    )

    ids.update(
        {
            "refund_mc_test_id": refund_mc_test["id"],
            "refund_mc_wx_id": refund_mc_wx["id"],
            "pay_fin_self_test_id": pay_fin_test["id"],
            "ord_fin_self_bank_id": ord_fin_bank["id"],
            "pay_fin_self_bank_id": pay_fin_bank["id"],
            "voucher_fin_self_bank_id": voucher_fin_bank["id"],
            "inv_fin_self_id": inv_fin_self["id"],
            "as_fin_self_approved_id": as_fin_self_approved["id"],
            "refund_fin_self_test_id": refund_fin_self_test["id"],
            "refund_fin_self_wx_id": refund_fin_self_wx["id"],
            "offer_sup_self_id": offer_sup_self["id"],
            "ord_sup_self_id": ord_sup_self["id"],
            "ord_sup_self_line_id": sup_self_line,
            "ship_sup_self_id": ship_sup_self["id"],
            "as_sup_self_disputed_id": as_sup_self_disputed["id"],
            "sup_as_ev": sup_as_ev,
            "quote_mx_self_id": quote_mx_self["id"],
            "as_mx_self_id": as_mx_self["id"],
            "as_mx_self_approved_id": as_mx_self_approved["id"],
            "as_ret_mx_self_id": as_ret_mx_self["id"],
            "as_for_plat_ref_req_id": as_for_plat_ref_req["id"],
            "dual_red_pdf": dual_red_pdf,
            "plat_wh_receipt_ev": plat_wh_receipt_ev,
            "cat_prod_img": cat_prod_img,
            "buyer_b_pay_ev": buyer_b_pay_ev,
            "buyer_b_as_ev": buyer_b_as_ev,
            "my_prod_img": my_prod_img,
            "clr_cr_prod_img": clr_cr_prod_img,
            "clr_ed_prod_img": clr_ed_prod_img,
            "wh_cr_prod_img": wh_cr_prod_img,
            "wh_ed_prod_img": wh_ed_prod_img,
            "shop_edit_prod_img": shop_edit_prod_img,
            "pv_issue_pdf": pv_issue_pdf,
            "pv_red_pdf": pv_red_pdf,
            "unlinked_inv_pdf": unlinked_inv_pdf,
            "custom_role_staff_subset_id": custom_role_staff_subset["id"],
            "supplier_y_id": supplier_y["id"],
            "buyer_a_unlinked_as_ev": buyer_a_unlinked_as_ev,
            "custom_role_plat_id": custom_role_plat["id"],
            "custom_binding_plat_id": custom_binding_plat["id"],
            "custom_role_inv_subset_id": custom_role_inv_subset["id"],
            "custom_role_my_id": custom_role_my["id"],
            "pickup_point_y_id": pickup_point_y_id,
            "lot_plat_suspend_id": lot_plat_suspend["id"],
            "pay_wx_plat_closing_id": pay_wx_plat_closing["id"],
            "offer_plat_suspend_id": offer_plat_suspend["id"],
            "offer_mer_suspend_id": offer_mer_suspend["id"],
            "offer_pending_wh_id": offer_pending_wh["id"],
            "offer_suspended_resubmit_id": offer_suspended_resubmit["id"],
            "apt_reply_clr_id": apt_reply_clr["id"],
            "apt_mer_cancel_id": apt_mer_cancel["id"],
            "apt_mer_cancel_clr_id": apt_mer_cancel_clr["id"],
            "quote_mer_withdraw_id": quote_mer_withdraw["id"],
            "dispatch_a_waybill_id": disp_a_extra["id"],
            "dispatch_a_waybill_line_id": ord_drop_a["lines"][0]["lineId"],
            "offer_drop_a_id": offer_drop_a["id"],
            "ord_drop_a_id": ord_drop_a["id"],
            "ship_drop_a_id": ship_drop_a["id"],
        }
    )
    meta.update(
        {
            "offer_pending_wh_version": offer_pending_wh["version"],
            "refund_mc_test_amount": refund_mc_test["amountCents"],
            "refund_mc_wx_amount": refund_mc_wx["amountCents"],
            "refund_fin_self_test_amount": refund_fin_self_test["amountCents"],
            "refund_fin_self_wx_amount": refund_fin_self_wx["amountCents"],
            "pay_fin_self_test_amount": pay_fin_test["amountCents"],
            "pay_fin_self_test_payee": pay_fin_test["payeeRef"],
            "voucher_fin_self_bank_amount": pay_fin_bank["amountCents"],
            "voucher_fin_self_bank_payee": pay_fin_bank["payeeRef"],
        }
    )
