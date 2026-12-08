#!/usr/bin/env python3
"""黑盒权限测试夹具构造器（100% 通过真实 HTTP API 构造身份与业务单据）。

先调用 tools/seed_demo.py 灌入混合 B2B 演示种子，再通过标准 HTTP 接口补充：
- 完整 16 类测试身份（双买家、商家 X 店主与受限角色成员、商家 Y 店主、平台四角色、双供应商成员、未登录、禁用账号、撤销角色重放账号）；
- 覆盖全部 29 个 ReadView 与 83 个 CommandId 的真实业务资源 ID；
- 权威归属表（resource_owners）与受害者敏感数据标记（victim_markers），用于越权防泄漏校验与用例构造自检。
"""
from __future__ import annotations

import base64
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import secrets
import subprocess
import sys
import time
from typing import Any
import uuid

from http_client import BlackBoxClient, HttpResult, ROOT

PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII="
PDF_B64 = base64.b64encode(b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n").decode("ascii")


@dataclass
class Principal:
    key: str
    label: str
    login: str
    user_id: str
    token: str | None
    authenticated: bool = False
    enabled: bool = True
    merchant_ids: set[str] = field(default_factory=set)
    owned_merchant_ids: set[str] = field(default_factory=set)
    merchant_permissions: dict[str, set[str]] = field(default_factory=dict)
    supplier_ids: set[str] = field(default_factory=set)
    platform_roles: set[str] = field(default_factory=set)
    platform_permissions: set[str] = field(default_factory=set)


@dataclass
class ResourceOwner:
    kind: str
    resource_id: str
    owner_user_id: str = ""
    merchant_id: str = ""
    supplier_id: str = ""


@dataclass
class AccessFixtures:
    client: BlackBoxClient
    principals: dict[str, Principal]
    ids: dict[str, str]
    meta: dict[str, Any]
    resource_owners: dict[tuple[str, str], ResourceOwner]
    victim_markers: list[str]

    def token(self, principal_key: str) -> str | None:
        return self.principals[principal_key].token

    def register_owner(
        self,
        kind: str,
        resource_id: str,
        owner_user_id: str = "",
        merchant_id: str = "",
        supplier_id: str = "",
    ) -> None:
        if resource_id:
            self.resource_owners[(kind, resource_id)] = ResourceOwner(
                kind=kind,
                resource_id=resource_id,
                owner_user_id=owner_user_id,
                merchant_id=merchant_id,
                supplier_id=supplier_id,
            )


def _must_ok(res: HttpResult, label: str) -> Any:
    if res.status != 200:
        raise RuntimeError(f"夹具准备失败 [{label}]: {res.method} {res.path} -> HTTP {res.status}: {res.body_text[:400]}")
    return res.data


def _future_iso(hours: int = 72) -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat().replace("+00:00", "Z")


def _past_iso(minutes: int = 2) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")


def _auth_post_respecting_rate_limit(client: BlackBoxClient, path: str, body: dict[str, Any]) -> HttpResult:
    """遵循后端 60/min 认证限流：遇 429 RATE_LIMITED 时等待下一个分钟窗口后重试。"""
    resp = client.request("POST", path, body)
    for _ in range(2):
        if resp.status != 429 or resp.error_code != "RATE_LIMITED":
            break
        wait_sec = max(0.5, 60.2 - (time.time() % 60.0))
        time.sleep(wait_sec)
        resp = client.request("POST", path, body)
    return resp


def _login(client: BlackBoxClient, login: str, password: str) -> tuple[str, str]:
    data = _must_ok(_auth_post_respecting_rate_limit(client, "/api/auth/login", {"login": login, "password": password}), f"login:{login}")
    return data["userId"], data["token"]


def _register(client: BlackBoxClient, prefix: str) -> tuple[str, str, str]:
    login = f"{prefix}_{uuid.uuid4().hex[:8]}"
    password = f"P0Pass!{secrets.token_urlsafe(10)}"
    data = _must_ok(_auth_post_respecting_rate_limit(client, "/api/auth/register", {"login": login, "password": password}), f"reg:{login}")
    return login, data["userId"], data["token"]


def _upload_evidence(client: BlackBoxClient, token: str, purpose: str, is_pdf: bool = False, tag: str = "") -> str:
    if is_pdf:
        pdf_bytes = f"%PDF-1.4\n% {tag or uuid.uuid4().hex}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n".encode("ascii")
        b64 = base64.b64encode(pdf_bytes).decode("ascii")
    else:
        b64 = PNG_B64
    payload = {
        "mediaType": "application/pdf" if is_pdf else "image/png",
        "base64": b64,
        "purpose": purpose,
    }
    return _must_ok(client.command("evidence.upload", payload, token), f"evidence:{purpose}")["id"]


def _hydrate_principal(client: BlackBoxClient, key: str, label: str, login: str, user_id: str, token: str | None) -> Principal:
    p = Principal(key=key, label=label, login=login, user_id=user_id, token=token, authenticated=bool(token), enabled=True)
    if token:
        me = client.request("GET", "/api/me", token=token)
        if me.status == 200 and isinstance(me.data, dict):
            for m in me.data.get("merchants", []):
                if isinstance(m, dict) and m.get("id"):
                    mid = m["id"]
                    p.merchant_ids.add(mid)
                    if m.get("owner"):
                        p.owned_merchant_ids.add(mid)
                    p.merchant_permissions[mid] = set(m.get("permissions", []))
            p.supplier_ids = {s["id"] for s in me.data.get("suppliers", []) if isinstance(s, dict) and s.get("id")}
            p.platform_roles = set(me.data.get("platformRoles", []))
            p.platform_permissions = set(me.data.get("permissions", []))
    return p


def _place_paid_order(
    client: BlackBoxClient,
    buyer_token: str,
    listing_id: str,
    qty: int,
    channel: str,
    delivery: dict[str, Any],
    finance_token: str | None = None,
    pickup_point_id: str = "",
) -> tuple[dict[str, Any], dict[str, Any]]:
    """构造一笔已付款（TEST 或 WECHAT 模拟器）或待付款订单。"""
    preview_body: dict[str, Any] = {
        "selections": [{"listingId": listing_id, "quantity": qty, "quotationId": ""}],
        "delivery": delivery,
    }
    if pickup_point_id:
        preview_body["pickupPointId"] = pickup_point_id
    prev = _must_ok(client.command("checkout.preview", preview_body, buyer_token), "preview")
    order = _must_ok(client.command("order.place", {"checkoutQuoteId": prev["id"]}, buyer_token), "place")
    pay = _must_ok(client.command("payment.create", {"orderId": order["id"], "channel": channel}, buyer_token), "pay")
    if channel == "TEST" and finance_token:
        _must_ok(
            client.command(
                "payment.testConfirm",
                {
                    "paymentId": pay["id"],
                    "amountCents": pay["amountCents"],
                    "payeeRef": pay["payeeRef"],
                    "providerTradeNo": f"TEST-P0-{uuid.uuid4().hex[:12]}",
                },
                finance_token,
            ),
            "testConfirm",
        )
    elif channel == "WECHAT":
        _must_ok(client.request("POST", "/api/wechat/prepay", {"paymentId": pay["id"]}, token=buyer_token), "wxPrepay")
        _must_ok(
            client.request("POST", "/api/wechat/simulator/pay", {"paymentId": pay["id"], "outcome": "SUCCESS"}, token=buyer_token),
            "wxSimPay",
        )
    return order, pay


def build_fixtures(
    client: BlackBoxClient,
    admin_login: str,
    admin_password: str,
    data_root: Path,
) -> AccessFixtures:
    """运行 seed_demo.py 并补齐全部身份、资源归属表及敏感数据标记。"""
    data_root.mkdir(parents=True, exist_ok=True)
    creds_path = data_root / "demo-accounts.json"
    seed_cmd = [
        sys.executable,
        str(ROOT / "tools" / "seed_demo.py"),
        "--base-url",
        client.base_url,
        "--admin-login",
        admin_login,
        "--admin-password",
        admin_password,
        "--credentials-out",
        str(creds_path),
        "--quiet",
    ]
    proc = subprocess.run(seed_cmd, cwd=ROOT, text=True, encoding="utf-8", errors="replace", capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(f"seed_demo.py 执行失败 (exit={proc.returncode}):\n{proc.stdout}\n{proc.stderr}")

    seed_doc = json.loads(creds_path.read_text(encoding="utf-8"))
    acc_by_login = {a["login"]: a for a in seed_doc["accounts"]}
    samples = seed_doc.get("samples", {})

    principals: dict[str, Principal] = {
        "anonymous": Principal("anonymous", "未登录匿名访问者", "", "", None),
    }

    def load_seeded(key: str, login: str, label: str) -> Principal:
        pwd = admin_password if login == admin_login else acc_by_login[login]["password"]
        uid, tok = _login(client, login, pwd)
        p = _hydrate_principal(client, key, label, login, uid, tok)
        principals[key] = p
        return p

    admin = load_seeded("platform_admin", admin_login, "平台管理员")
    reviewer = load_seeded("platform_reviewer", "demo_reviewer", "平台审核员")
    finance = load_seeded("platform_finance", "demo_finance", "平台财务经办")
    finance2 = load_seeded("platform_finance_2", "demo_finance_checker", "平台财务复核员")
    support = load_seeded("platform_support", "demo_support", "平台客服仲裁员")
    buyer_a = load_seeded("buyer_a", "demo_buyer_shop", "买家 A（门店采购）")
    buyer_b = load_seeded("buyer_b", "demo_buyer_personal", "买家 B（个体进货）")
    seller_x = load_seeded("merchant_x_owner", "demo_seller_self", "商家 X 店主（自营）")
    seller_y = load_seeded("merchant_y_owner", "demo_seller_factory", "商家 Y 店主（工厂）")
    supplier_a = load_seeded("supplier_member", "demo_supplier_partner", "供应商 A 成员")

    merchant_x_id = next(iter(seller_x.merchant_ids))
    merchant_y_id = next(iter(seller_y.merchant_ids))
    supplier_x_id = samples.get("selfSupplierId") or next(iter(supplier_a.supplier_ids))

    # 补充受限商家角色成员（FULFILLMENT 与 CATALOG）
    ful_login, ful_uid, ful_tok = _register(client, "p0_mx_ful")
    _must_ok(
        client.command("merchant.member", {"merchantId": merchant_x_id, "userId": ful_uid, "roles": ["FULFILLMENT"]}, seller_x.token),
        "bind_mx_fulfillment",
    )
    principals["merchant_x_fulfillment"] = _hydrate_principal(
        client, "merchant_x_fulfillment", "商家 X 受限履约成员", ful_login, ful_uid, ful_tok
    )

    cat_login, cat_uid, cat_tok = _register(client, "p0_mx_cat")
    _must_ok(
        client.command("merchant.member", {"merchantId": merchant_x_id, "userId": cat_uid, "roles": ["CATALOG"]}, seller_x.token),
        "bind_mx_catalog",
    )
    principals["merchant_x_catalog"] = _hydrate_principal(
        client, "merchant_x_catalog", "商家 X 受限商品成员", cat_login, cat_uid, cat_tok
    )

    af_login, af_uid, af_tok = _register(client, "p0_mx_af")
    _must_ok(
        client.command("merchant.member", {"merchantId": merchant_x_id, "userId": af_uid, "roles": ["AFTERSALES"]}, seller_x.token),
        "bind_mx_aftersales",
    )
    principals["merchant_x_aftersales"] = _hydrate_principal(
        client, "merchant_x_aftersales", "商家 X 受限售后成员", af_login, af_uid, af_tok
    )

    # 补充第二供应商及成员（用于跨供应商越权与 SUPPLIER_API_SHIP）
    sup_b_login, sup_b_uid, sup_b_tok = _register(client, "p0_sup_other")
    sup_b = _must_ok(
        client.command(
            "supplier.create",
            {
                "merchantId": merchant_x_id,
                "name": "阶段0独立二号代发厂",
                "contactName": "林厂长",
                "contactPhone": "13900008899",
                "note": "用于跨供应商与ERP密钥鉴权验证",
            },
            seller_x.token,
        ),
        "create_supplier_b",
    )
    supplier_b_id = sup_b["id"]
    _must_ok(
        client.command("supplier.setMembers", {"supplierId": supplier_b_id, "memberUserIds": [sup_b_uid]}, seller_x.token),
        "set_supplier_b_members",
    )
    sup_b_key_view = _must_ok(
        client.request("POST", f"/api/suppliers/{supplier_b_id}/api-key", {}, token=seller_x.token),
        "rotate_supplier_b_key",
    )
    principals["supplier_other"] = _hydrate_principal(
        client, "supplier_other", "供应商 B 成员", sup_b_login, sup_b_uid, sup_b_tok
    )

    # 被禁用账号（先拿到有效 Bearer Token，再由管理员禁用）
    dis_login, dis_uid, dis_tok = _register(client, "p0_disabled")
    _must_ok(
        client.command("platform.userStatus", {"userId": dis_uid, "enabled": False, "reason": "阶段0禁用账号验证"}, admin.token),
        "disable_user",
    )
    principals["disabled_user"] = Principal(
        "disabled_user", "被禁用账号", dis_login, dis_uid, dis_tok, authenticated=True, enabled=False
    )

    # 独立可注销账号与可申请入驻账号
    del_login, del_uid, del_tok = _register(client, "p0_deletable")
    principals["deletable_buyer"] = _hydrate_principal(client, "deletable_buyer", "可注销纯净买家", del_login, del_uid, del_tok)

    app_login, app_uid, app_tok = _register(client, "p0_applicant")
    principals["applicant_user"] = _hydrate_principal(client, "applicant_user", "准入申请用户", app_login, app_uid, app_tok)

    # 权限撤销重放账号（保留未撤销状态供专门用例演练：执行成功 -> 撤销角色 -> 重放旧 Idempotency-Key）
    rev_login, rev_uid, rev_tok = _register(client, "p0_revoked_replay")
    _must_ok(
        client.command("merchant.member", {"merchantId": merchant_x_id, "userId": rev_uid, "roles": ["CATALOG"]}, seller_x.token),
        "grant_revoked_replay_role",
    )
    principals["revoked_role_user"] = _hydrate_principal(
        client, "revoked_role_user", "撤销角色重放测试账号", rev_login, rev_uid, rev_tok
    )

    # 构造核心业务夹具
    delivery_a = {
        "method": "SHIP",
        "receiver": "陈店长专属收货人",
        "phone": "13857108801",
        "address": "杭州市西湖区文三路259号私密仓库888号",
    }
    delivery_b = {
        "method": "SHIP",
        "receiver": "买家B收货人",
        "phone": "13666669999",
        "address": "宁波市鄞州区测试路66号",
    }
    pickup_delivery_a = {
        "method": "PICKUP",
        "receiver": "陈店长自提人",
        "phone": "13857108801",
        "address": "",
    }

    # 读取商家 X 现有商品、自提点、清仓批次与批发 Offer
    mx_lots = _must_ok(client.query("lots", seller_x.token, scope="merchant", merchant_id=merchant_x_id), "mx_lots")["items"]
    mx_offers = _must_ok(client.query("offers", seller_x.token, scope="merchant", merchant_id=merchant_x_id), "mx_offers")["items"]
    mx_pps = _must_ok(client.query("pickupPoints", seller_x.token, scope="merchant", merchant_id=merchant_x_id), "mx_pps")["items"]

    # 找到支持 SHIP+PICKUP 的自营批发 SKU（避开 dropship）与可议价清仓批次
    published_wholesale = next(
        (o for o in mx_offers if o.get("fulfillmentMode", "COMPANY_WAREHOUSE") == "COMPANY_WAREHOUSE"),
        mx_offers[0],
    )
    published_clearance = next((l for l in mx_lots if l.get("negotiable")), mx_lots[0])
    pickup_point_x_id = mx_pps[0]["id"]

    # 为商家 X 新建混批规则、商品图片、可修订的清仓/批发商品、以及供应商 B 代发商品
    mx_prod_img = _upload_evidence(client, seller_x.token, "PRODUCT")
    mx_qual_img = _upload_evidence(client, seller_x.token, "QUALIFICATION")
    mixed_x = _must_ok(
        client.command(
            "wholesale.mixed",
            {
                "merchantId": merchant_x_id,
                "thresholdType": "QUANTITY",
                "minimum": 2,
                "waiveSkuMinimum": False,
                "quantityUnit": "件",
            },
            seller_x.token,
        ),
        "mixed_x",
    )

    # 独立测试用清仓与批发商品（便于 suspend / revise / reprice / resubmit / review）
    lot_pending = _must_ok(
        client.command(
            "clearance.create",
            {
                "merchantId": merchant_x_id,
                "title": "阶段0权限测试清仓批次",
                "category": "EQUIPMENT",
                "saleMode": "PIECE",
                "assets": [{"assetRef": f"P0-ASSET-{uuid.uuid4().hex[:6]}", "name": "展示柜", "quantity": 10, "unit": "台"}],
                "priceCents": 12000,
                "negotiable": True,
                "disclosure": {
                    "condition": "USED_EQUIPMENT",
                    "defects": "轻微划痕",
                    "manufactureYear": 2024,
                    "publicLocation": "杭州测试仓",
                    "images": [mx_prod_img],
                    "handoverTerms": "当面核验",
                    "afterSalesTerms": "仅测试",
                    "policyVersion": "p0-1",
                },
                "deliveryMethods": ["SHIP", "PICKUP"],
                "deliveryFeeCents": 500,
                "expiresAt": _future_iso(96),
            },
            seller_x.token,
        ),
        "lot_pending",
    )
    lot_suspend_revise = _must_ok(
        client.command(
            "clearance.create",
            {
                "merchantId": merchant_x_id,
                "title": "阶段0下架修订清仓批次",
                "category": "EQUIPMENT",
                "saleMode": "PIECE",
                "assets": [{"assetRef": f"P0-REV-{uuid.uuid4().hex[:6]}", "name": "冷柜", "quantity": 5, "unit": "台"}],
                "priceCents": 15000,
                "negotiable": True,
                "disclosure": {
                    "condition": "USED_EQUIPMENT",
                    "defects": "轻微痕迹",
                    "manufactureYear": 2024,
                    "publicLocation": "杭州测试仓",
                    "images": [mx_prod_img],
                    "handoverTerms": "当面核验",
                    "afterSalesTerms": "仅测试",
                    "policyVersion": "p0-1",
                },
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 500,
                "expiresAt": _future_iso(96),
            },
            seller_x.token,
        ),
        "lot_suspend_revise",
    )
    _must_ok(
        client.command(
            "listing.review",
            {"listingId": lot_suspend_revise["id"], "expectedContentVersion": lot_suspend_revise["version"], "approve": True, "reason": "阶段0审核"},
            reviewer.token,
        ),
        "approve_lot_revise",
    )
    _must_ok(
        client.command("listing.suspend", {"listingId": lot_suspend_revise["id"], "reason": "准备修订"}, seller_x.token),
        "suspend_lot_revise",
    )

    offer_editable = _must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": merchant_x_id,
                "spuId": f"spu-p0-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-{uuid.uuid4().hex[:6]}",
                "title": "阶段0批发测试耗材",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 2,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 1000}],
                "mixedGroupId": mixed_x["id"],
                "deliveryMethods": ["SHIP", "PICKUP"],
                "deliveryFeeCents": 200,
                "description": "阶段0批发商品",
                "images": [mx_prod_img],
                "stock": 500,
            },
            seller_x.token,
        ),
        "offer_editable",
    )
    _must_ok(
        client.command(
            "listing.review",
            {"listingId": offer_editable["id"], "expectedContentVersion": offer_editable["version"], "approve": True, "reason": "阶段0通过"},
            reviewer.token,
        ),
        "approve_offer_editable",
    )

    offer_revise_target = _must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": merchant_x_id,
                "spuId": f"spu-p0-rev-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-REV-{uuid.uuid4().hex[:6]}",
                "title": "阶段0修订批发商品",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 2,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 1200}],
                "mixedGroupId": "",
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 100,
                "description": "待下架修订",
                "images": [mx_prod_img],
                "stock": 100,
            },
            seller_x.token,
        ),
        "offer_revise_target",
    )
    _must_ok(
        client.command(
            "listing.review",
            {"listingId": offer_revise_target["id"], "expectedContentVersion": offer_revise_target["version"], "approve": True, "reason": "通过后再下架供修订"},
            reviewer.token,
        ),
        "approve_offer_revise",
    )
    _must_ok(
        client.command("listing.suspend", {"listingId": offer_revise_target["id"], "reason": "准备修订"}, seller_x.token),
        "suspend_offer_revise",
    )

    # 为供应商 B 创建一件代发商品并下单付款生成派单（供 SUPPLIER_API_SHIP 使用）
    offer_drop_b = _must_ok(
        client.command(
            "wholesale.create",
            {
                "merchantId": merchant_x_id,
                "spuId": f"spu-p0-db-{uuid.uuid4().hex[:6]}",
                "skuCode": f"SKU-P0-DB-{uuid.uuid4().hex[:6]}",
                "title": "阶段0供应商B代发商品",
                "category": "GENERAL",
                "unit": "件",
                "minOrderQty": 1,
                "purchaseStep": 1,
                "tiers": [{"threshold": 1, "unitPriceCents": 2000}],
                "mixedGroupId": "",
                "deliveryMethods": ["SHIP"],
                "deliveryFeeCents": 0,
                "description": "代发B测试",
                "images": [mx_prod_img],
                "stock": 50,
                "fulfillmentMode": "SUPPLIER_DROPSHIP",
                "supplierId": supplier_b_id,
                "supplierSkuCode": "SUP-B-SKU-1",
                "supplierCostCents": 1200,
            },
            seller_x.token,
        ),
        "offer_drop_b",
    )
    _must_ok(
        client.command(
            "listing.review",
            {"listingId": offer_drop_b["id"], "expectedContentVersion": offer_drop_b["version"], "approve": True, "reason": "通过"},
            reviewer.token,
        ),
        "approve_drop_b",
    )
    ord_drop_b, _ = _place_paid_order(client, buyer_a.token, offer_drop_b["id"], 2, "TEST", delivery_a, finance.token)
    disp_b_list = _must_ok(
        client.query("dispatches", seller_x.token, scope="merchant", merchant_id=merchant_x_id, supplier_id=supplier_b_id),
        "disp_b_list",
    )["items"]
    dispatch_b_id = next(d["id"] for d in disp_b_list if d["orderId"] == ord_drop_b["id"])

    # 为买家 B 创建本人订单与抬头（用于跨买家 IDOR 对照与自证校验）
    buyer_b_order, _ = _place_paid_order(client, buyer_b.token, offer_editable["id"], 2, "TEST", delivery_b, finance.token)
    buyer_b_profile = _must_ok(
        client.command(
            "invoice.profileSave",
            {"invoiceType": "NORMAL", "buyerKind": "PERSONAL", "title": "买家B个人抬头", "email": "buyerb@example.com"},
            buyer_b.token,
        ),
        "buyer_b_profile",
    )

    # 买家 A 额外订单集合：
    # 1) 待下单预览（order.place）、待支付/待取消订单（payment.create / order.cancel）
    quote_for_place = _must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_editable["id"], "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "quote_for_place",
    )
    quote_for_cancel = _must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_editable["id"], "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "quote_for_cancel",
    )
    order_for_cancel = _must_ok(
        client.command("order.place", {"checkoutQuoteId": quote_for_cancel["id"]}, buyer_a.token),
        "order_for_cancel",
    )
    quote_for_pay_create = _must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_editable["id"], "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "quote_for_pay_create",
    )
    order_for_pay_create = _must_ok(
        client.command("order.place", {"checkoutQuoteId": quote_for_pay_create["id"]}, buyer_a.token),
        "order_for_pay_create",
    )

    # 2) TEST 待核验支付单（payment.testConfirm）
    quote_test_pay = _must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_editable["id"], "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "quote_test_pay",
    )
    order_test_pay = _must_ok(client.command("order.place", {"checkoutQuoteId": quote_test_pay["id"]}, buyer_a.token), "ord_test_pay")
    pay_test_pending = _must_ok(
        client.command("payment.create", {"orderId": order_test_pay["id"], "channel": "TEST"}, buyer_a.token),
        "pay_test_pending",
    )

    # 3) BANK 待核验水单、待认领订单、CLOSING 待关单订单
    quote_bank_close = _must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_editable["id"], "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "quote_bank_close",
    )
    order_bank_close = _must_ok(client.command("order.place", {"checkoutQuoteId": quote_bank_close["id"]}, buyer_a.token), "ord_bank_close")
    pay_bank_close = _must_ok(
        client.command("payment.create", {"orderId": order_bank_close["id"], "channel": "BANK"}, buyer_a.token),
        "pay_bank_close",
    )
    _must_ok(client.command("order.cancel", {"orderId": order_bank_close["id"]}, buyer_a.token), "close_bank_order_to_closing")

    quote_bank_claim = _must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_editable["id"], "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "quote_bank_claim",
    )
    order_bank_claim = _must_ok(client.command("order.place", {"checkoutQuoteId": quote_bank_claim["id"]}, buyer_a.token), "ord_bank_claim")

    # 4) WECHAT 待预支付单（CLOSING 关单测试单放在 admin run-jobs 之后创建，避免被 sweep 自动关单）
    quote_wx_pending = _must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_editable["id"], "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "quote_wx_pending",
    )
    order_wx_pending = _must_ok(client.command("order.place", {"checkoutQuoteId": quote_wx_pending["id"]}, buyer_a.token), "ord_wx_pending")
    pay_wx_pending = _must_ok(
        client.command("payment.create", {"orderId": order_wx_pending["id"], "channel": "WECHAT"}, buyer_a.token),
        "pay_wx_pending",
    )

    # 5) 主履约订单：已付待发货、已发货待签收/改单号、自提 READY
    ord_for_ship, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 4, "WECHAT", delivery_a)
    ship_for_receive = _must_ok(
        client.command(
            "shipment.create",
            {
                "orderId": ord_for_ship["id"],
                "quantities": {ord_for_ship["lines"][0]["lineId"]: 2},
                "carrier": "顺丰速运",
                "carrierCode": "SF",
                "trackingNo": f"SF-P0-{uuid.uuid4().hex[:8]}",
                "pickupLocation": "",
                "pickupExpiresAt": None,
            },
            seller_x.token,
        ),
        "ship_for_receive",
    )

    ord_pickup_extra, _ = _place_paid_order(
        client, buyer_a.token, offer_editable["id"], 2, "TEST", pickup_delivery_a, finance.token, pickup_point_id=pickup_point_x_id
    )
    ship_pickup_extra = _must_ok(
        client.command(
            "shipment.create",
            {
                "orderId": ord_pickup_extra["id"],
                "quantities": {ord_pickup_extra["lines"][0]["lineId"]: 2},
                "carrier": "",
                "carrierCode": "",
                "trackingNo": "",
                "pickupLocation": "",
                "pickupExpiresAt": _future_iso(48),
            },
            seller_x.token,
        ),
        "ship_pickup_extra",
    )
    pickup_extra_code = _must_ok(
        client.request("GET", f"/api/pickup-code/{ship_pickup_extra['id']}", token=buyer_a.token),
        "pickup_extra_code",
    )["code"]

    # 6) 售后全状态簇（分别用独立已付订单避免预算干扰）
    buyer_a_as_ev = _upload_evidence(client, buyer_a.token, "AFTERSALES")
    buyer_a_pay_ev = _upload_evidence(client, buyer_a.token, "PAYMENT")

    ord_as_open, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 6, "TEST", delivery_a, finance.token)
    as_line = ord_as_open["lines"][0]["lineId"]

    # 6a. APPLIED -> 用于商家审核与撤回
    as_applied_review = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_as_open["id"], "type": "REFUND_ONLY", "quantities": {as_line: 1}, "includeFreight": False, "reason": "商家审核测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_applied_review",
    )
    as_applied_withdraw = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_as_open["id"], "type": "REFUND_ONLY", "quantities": {as_line: 1}, "includeFreight": False, "reason": "买家撤回测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_applied_withdraw",
    )
    # 6b. REJECTED -> 用于买家申诉 dispute
    as_rejected = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_as_open["id"], "type": "REFUND_ONLY", "quantities": {as_line: 1}, "includeFreight": False, "reason": "申诉测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_rejected_open",
    )
    _must_ok(
        client.command("aftersales.review", {"afterSalesId": as_rejected["id"], "approve": False, "reason": "驳回进入申诉"}, seller_x.token),
        "as_rejected_review",
    )
    # 6c. DISPUTED -> 用于平台仲裁 review
    as_disputed = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_as_open["id"], "type": "REFUND_ONLY", "quantities": {as_line: 1}, "includeFreight": False, "reason": "平台仲裁测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_disputed_open",
    )
    _must_ok(
        client.command("aftersales.review", {"afterSalesId": as_disputed["id"], "approve": False, "reason": "驳回"}, seller_x.token),
        "as_disputed_reject",
    )
    _must_ok(
        client.command("aftersales.dispute", {"afterSalesId": as_disputed["id"], "reason": "申请平台介入"}, buyer_a.token),
        "as_disputed_escalate",
    )

    # 6d. 退货退款流：RETURN_REQUIRED -> aftersales.return；RETURN_IN_TRANSIT -> aftersales.inspect
    ord_ret, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 4, "TEST", delivery_a, finance.token)
    ret_line = ord_ret["lines"][0]["lineId"]
    ship_ret = _must_ok(
        client.command(
            "shipment.create",
            {"orderId": ord_ret["id"], "quantities": {ret_line: 4}, "carrier": "顺丰", "carrierCode": "SF", "trackingNo": f"SF-RET-{uuid.uuid4().hex[:6]}", "pickupLocation": "", "pickupExpiresAt": None},
            seller_x.token,
        ),
        "ship_ret",
    )
    _must_ok(client.command("shipment.receive", {"shipmentId": ship_ret["id"], "cumulative": {ret_line: 4}}, buyer_a.token), "recv_ret")
    as_ret_req = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_ret["id"], "type": "RETURN_REFUND", "quantities": {ret_line: 2}, "includeFreight": False, "reason": "退货发货测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_ret_req_open",
    )
    _must_ok(
        client.command("aftersales.review", {"afterSalesId": as_ret_req["id"], "approve": True, "reason": "同意退货"}, seller_x.token),
        "as_ret_req_approve",
    )
    as_ret_transit = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_ret["id"], "type": "RETURN_REFUND", "quantities": {ret_line: 2}, "includeFreight": False, "reason": "验货测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_ret_transit_open",
    )
    _must_ok(
        client.command("aftersales.review", {"afterSalesId": as_ret_transit["id"], "approve": True, "reason": "同意退货"}, seller_x.token),
        "as_ret_transit_approve",
    )
    _must_ok(
        client.command("aftersales.return", {"afterSalesId": as_ret_transit["id"], "carrier": "中通", "trackingNo": "ZTO-RET-001"}, buyer_a.token),
        "as_ret_transit_ship",
    )

    # 6e. APPROVED -> refund.request；REQUESTED -> refund.confirm & refund.cancel；WECHAT REQUESTED -> /api/wechat/refund
    ord_ref, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 6, "TEST", delivery_a, finance.token)
    ref_line = ord_ref["lines"][0]["lineId"]
    as_for_ref_req = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_ref["id"], "type": "REFUND_ONLY", "quantities": {ref_line: 2}, "includeFreight": False, "reason": "申请退款测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_for_ref_req",
    )
    _must_ok(client.command("aftersales.review", {"afterSalesId": as_for_ref_req["id"], "approve": True, "reason": "同意"}, seller_x.token), "as_for_ref_req_ok")

    as_for_ref_confirm = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_ref["id"], "type": "REFUND_ONLY", "quantities": {ref_line: 2}, "includeFreight": False, "reason": "确认退款测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_for_ref_confirm",
    )
    _must_ok(client.command("aftersales.review", {"afterSalesId": as_for_ref_confirm["id"], "approve": True, "reason": "同意"}, seller_x.token), "as_for_ref_confirm_ok")
    refund_for_confirm = _must_ok(client.command("refund.request", {"afterSalesId": as_for_ref_confirm["id"]}, seller_x.token), "refund_for_confirm")

    as_for_ref_cancel = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_ref["id"], "type": "REFUND_ONLY", "quantities": {ref_line: 2}, "includeFreight": False, "reason": "取消退款测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_for_ref_cancel",
    )
    _must_ok(client.command("aftersales.review", {"afterSalesId": as_for_ref_cancel["id"], "approve": True, "reason": "同意"}, seller_x.token), "as_for_ref_cancel_ok")
    refund_for_cancel = _must_ok(client.command("refund.request", {"afterSalesId": as_for_ref_cancel["id"]}, seller_x.token), "refund_for_cancel")

    # 微信退款单（供 /api/wechat/refund 与 wechat.refundAbnormalResolve）
    ord_wx_ref, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 2, "WECHAT", delivery_a)
    as_wx_ref = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_wx_ref["id"], "type": "REFUND_ONLY", "quantities": {ord_wx_ref["lines"][0]["lineId"]: 2}, "includeFreight": False, "reason": "微信退款测试", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_wx_ref",
    )
    _must_ok(client.command("aftersales.review", {"afterSalesId": as_wx_ref["id"], "approve": True, "reason": "同意"}, seller_x.token), "as_wx_ref_ok")
    refund_wx = _must_ok(client.command("refund.request", {"afterSalesId": as_wx_ref["id"]}, seller_x.token), "refund_wx")

    # 7) 发票夹具：抬头删除、待开具、待驳回、待红冲（先开具再退款进入 RED_FLUSH_REQUIRED）
    inv_prof_del = _must_ok(
        client.command(
            "invoice.profileSave",
            {"invoiceType": "NORMAL", "buyerKind": "ENTERPRISE", "title": "阶段0待删企业抬头", "taxId": "91330100MA27P00001", "email": "del@example.com"},
            buyer_a.token,
        ),
        "inv_prof_del",
    )
    ord_inv_req, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 2, "TEST", delivery_a, finance.token)
    ord_inv_issue, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 2, "TEST", delivery_a, finance.token)
    inv_issue_req = _must_ok(
        client.command("invoice.request", {"orderId": ord_inv_issue["id"], "profileId": samples["buyerInvoiceProfileId"]}, buyer_a.token),
        "inv_issue_req",
    )
    ord_inv_reject, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 2, "TEST", delivery_a, finance.token)
    inv_reject_req = _must_ok(
        client.command("invoice.request", {"orderId": ord_inv_reject["id"], "profileId": samples["buyerInvoiceProfileId"]}, buyer_a.token),
        "inv_reject_req",
    )
    ord_inv_red, _ = _place_paid_order(client, buyer_a.token, offer_editable["id"], 2, "TEST", delivery_a, finance.token)
    inv_red_req = _must_ok(
        client.command("invoice.request", {"orderId": ord_inv_red["id"], "profileId": samples["buyerInvoiceProfileId"]}, buyer_a.token),
        "inv_red_req",
    )
    fin_inv_pdf = _upload_evidence(client, finance.token, "INVOICE", is_pdf=True)
    _must_ok(
        client.command(
            "invoice.issue",
            {"invoiceId": inv_red_req["id"], "invoiceNo": f"P0-INV-RED-{uuid.uuid4().hex[:6]}", "evidenceId": fin_inv_pdf},
            finance.token,
        ),
        "issue_inv_for_red",
    )
    as_for_red = _must_ok(
        client.command(
            "aftersales.open",
            {"orderId": ord_inv_red["id"], "type": "REFUND_ONLY", "quantities": {ord_inv_red["lines"][0]["lineId"]: 2}, "includeFreight": False, "reason": "触发待红冲", "evidenceIds": [buyer_a_as_ev]},
            buyer_a.token,
        ),
        "as_for_red",
    )
    _must_ok(client.command("aftersales.review", {"afterSalesId": as_for_red["id"], "approve": True, "reason": "同意"}, seller_x.token), "as_for_red_ok")
    ref_for_red = _must_ok(client.command("refund.request", {"afterSalesId": as_for_red["id"]}, seller_x.token), "ref_for_red")
    _must_ok(
        client.command(
            "refund.confirm",
            {"refundId": ref_for_red["id"], "externalReference": f"P0-RED-REF-{uuid.uuid4().hex[:6]}", "amountCents": ref_for_red["amountCents"]},
            finance.token,
        ),
        "confirm_ref_for_red",
    )
    fin_issue_pdf = _upload_evidence(client, finance.token, "INVOICE", is_pdf=True)
    fin_red_pdf = _upload_evidence(client, finance.token, "INVOICE", is_pdf=True)

    # 8) 清仓议价与看货预约夹具
    quote_req = _must_ok(
        client.command("quotation.request", {"lotId": published_clearance["id"], "quantity": 1, "message": "阶段0询盘报价测试"}, buyer_a.token),
        "quote_req",
    )
    quote_issued = _must_ok(
        client.command("quotation.request", {"lotId": published_clearance["id"], "quantity": 1, "message": "阶段0确认报价测试"}, buyer_a.token),
        "quote_issued_req",
    )
    _must_ok(
        client.command("quotation.issue", {"quotationId": quote_issued["id"], "goodsCents": 100000, "expiresAt": _future_iso(48)}, seller_x.token),
        "quote_issued_reply",
    )
    quote_withdraw = _must_ok(
        client.command("quotation.request", {"lotId": published_clearance["id"], "quantity": 1, "message": "阶段0撤回询盘测试"}, buyer_a.token),
        "quote_withdraw_req",
    )
    apt_reply = _must_ok(
        client.command("appointment.request", {"lotId": published_clearance["id"], "requestedAt": _future_iso(24), "message": "阶段0预约回复测试"}, buyer_a.token),
        "apt_reply",
    )
    apt_cancel = _must_ok(
        client.command("appointment.request", {"lotId": published_clearance["id"], "requestedAt": _future_iso(30), "message": "阶段0预约取消测试"}, buyer_a.token),
        "apt_cancel",
    )

    # 9) 自定义角色、对账记录与临时商家（用于 merchant.review / resubmit / suspend / restore / sellerType）
    custom_role_mx = _must_ok(
        client.command(
            "role.create",
            {
                "scopeType": "MERCHANT",
                "scopeId": merchant_x_id,
                "code": f"P0_CUSTOM_{uuid.uuid4().hex[:6].upper()}",
                "name": "阶段0自定义只读岗",
                "permissions": ["merchant.order.read"],
            },
            seller_x.token,
        ),
        "custom_role_mx",
    )
    custom_binding_mx = _must_ok(
        client.command(
            "role.binding",
            {"userId": ful_uid, "scopeType": "MERCHANT", "scopeId": merchant_x_id, "roleId": custom_role_mx["id"], "enabled": True},
            seller_x.token,
        ),
        "custom_binding_mx",
    )
    recon = _must_ok(
        client.command(
            "finance.reconcile",
            {"merchantId": merchant_x_id, "sourceReference": "P0-DAILY-RECON", "rows": []},
            finance.token,
        ),
        "reconcile_x",
    )

    # 循环触发 admin run-jobs 直至全部 Outbox 与微信发货同步收敛（每次上限 100 条，消除随机 UUID 批次漂移）
    for job_round in range(1, 21):
        job_res = _must_ok(client.request("POST", "/api/admin/run-jobs", {}, token=admin.token), f"admin_run_jobs_{job_round}")
        delivered = int(job_res.get("deliveredEvents", 0)) if isinstance(job_res, dict) else 0
        wx_sweep = job_res.get("wechatShippingSweep", {}) if isinstance(job_res, dict) else {}
        synced = int(wx_sweep.get("synced", 0)) if isinstance(wx_sweep, dict) else 0
        if delivered == 0 and synced == 0:
            break
    else:
        raise RuntimeError("夹具构造失败：/api/admin/run-jobs 连续 20 轮仍未收敛")

    # 在 run-jobs 之后创建 WECHAT CLOSING 关单测试单，防止 sweep 提前关单
    quote_wx_closing = _must_ok(
        client.command(
            "checkout.preview",
            {"selections": [{"listingId": offer_editable["id"], "quantity": 2, "quotationId": ""}], "delivery": delivery_a},
            buyer_a.token,
        ),
        "quote_wx_closing",
    )
    order_wx_closing = _must_ok(client.command("order.place", {"checkoutQuoteId": quote_wx_closing["id"]}, buyer_a.token), "ord_wx_closing")
    pay_wx_closing = _must_ok(
        client.command("payment.create", {"orderId": order_wx_closing["id"], "channel": "WECHAT"}, buyer_a.token),
        "pay_wx_closing",
    )
    _must_ok(client.request("POST", "/api/wechat/prepay", {"paymentId": pay_wx_closing["id"]}, token=buyer_a.token), "prepay_wx_closing")
    _must_ok(client.command("order.cancel", {"orderId": order_wx_closing["id"]}, buyer_a.token), "cancel_wx_to_closing")

    # 采集各通用视图样本 ID（保证 29 个 ReadView 均有真实资源 ID 可单查！）
    vouchers_plat = _must_ok(client.query("vouchers", finance.token, scope="platform"), "vouchers_plat")["items"]
    reviews_mx = _must_ok(client.query("reviews", seller_x.token, scope="merchant", merchant_id=merchant_x_id), "reviews_mx")["items"]
    wx_ships = _must_ok(client.query("wechatShipping", seller_x.token, scope="merchant", merchant_id=merchant_x_id), "wx_ships_mx")["items"]
    wx_ships_mx = [
        w
        for w in wx_ships
        if w.get("merchantId") == merchant_x_id and w.get("buyerUserId") == buyer_a.user_id
    ]
    if not wx_ships_mx:
        raise RuntimeError(
            f"夹具构造失败：未能找到归属 merchant={merchant_x_id} 且 buyer={buyer_a.user_id} 的 WechatShippingSync 记录"
            f"（商家 X 共 {len(wx_ships)} 条）"
        )
    wx_ship_sync_id = wx_ships_mx[0]["id"]
    inbox_a = _must_ok(client.query("inbox", buyer_a.token, scope="buyer"), "inbox_a")["items"]
    audit_list = _must_ok(client.query("audit", admin.token, scope="platform"), "audit_list")["items"]
    outbox_list = _must_ok(client.query("outbox", admin.token, scope="platform"), "outbox_list")["items"]
    inbox_b = _must_ok(client.query("inbox", buyer_b.token, scope="buyer"), "inbox_b")["items"]
    if not inbox_a or not inbox_b:
        raise RuntimeError(f"夹具构造失败：run-jobs 收敛后 inbox_a({len(inbox_a)}) 或 inbox_b({len(inbox_b)}) 仍为空")

    # 确保有一条已审批的临时商家供 suspend/restore 测试（用新注册账号申请 -> 审核驳回 -> 重提 -> 审核通过）
    tmp_m_login, tmp_m_uid, tmp_m_tok = _register(client, "p0_tmp_mer")
    tmp_qual = _upload_evidence(client, tmp_m_tok, "QUALIFICATION")
    tmp_mer = _must_ok(
        client.command("merchant.apply", {"legalName": "阶段0临时审核商家", "qualificationRef": tmp_qual, "categories": ["GENERAL"]}, tmp_m_tok),
        "tmp_mer_apply",
    )
    # 申请商家后再水合 /api/me，确保 owned_merchant_ids 准确包含 tmp_mer["id"]
    principals["temp_merchant_owner"] = _hydrate_principal(client, "temp_merchant_owner", "临时商家店主", tmp_m_login, tmp_m_uid, tmp_m_tok)
    # 先驳回一次，再保留另一个 APPLIED 商家用于 merchant.review
    _must_ok(
        client.command("merchant.review", {"merchantId": tmp_mer["id"], "approve": False, "reason": "准备重提验证"}, reviewer.token),
        "tmp_mer_reject",
    )
    tmp_m2_login, tmp_m2_uid, tmp_m2_tok = _register(client, "p0_tmp_mer2")
    tmp_qual2 = _upload_evidence(client, tmp_m2_tok, "QUALIFICATION")
    tmp_mer_applied = _must_ok(
        client.command("merchant.apply", {"legalName": "阶段0待审商家", "qualificationRef": tmp_qual2, "categories": ["GENERAL"]}, tmp_m2_tok),
        "tmp_mer2_apply",
    )
    tmp_m3_login, tmp_m3_uid, tmp_m3_tok = _register(client, "p0_tmp_mer3")
    tmp_qual3 = _upload_evidence(client, tmp_m3_tok, "QUALIFICATION")
    tmp_mer_active = _must_ok(
        client.command("merchant.apply", {"legalName": "阶段0启停商家", "qualificationRef": tmp_qual3, "categories": ["GENERAL"]}, tmp_m3_tok),
        "tmp_mer3_apply",
    )
    _must_ok(
        client.command(
            "merchant.review",
            {"merchantId": tmp_mer_active["id"], "approve": True, "reason": "通过", "payeeRef": f"p0-payee-{uuid.uuid4().hex[:8]}", "sellerType": "MERCHANT"},
            reviewer.token,
        ),
        "tmp_mer3_approve",
    )
    # 独立已通过且从未配置 Logo 的 ACTIVE 商家，专供 PUBLIC_SHOP_LOGO:missing_logo 断言 404，避免与 seed_demo / merchant.storefront 写入冲突
    tmp_m4_login, tmp_m4_uid, tmp_m4_tok = _register(client, "p0_tmp_mer_nologo")
    tmp_qual4 = _upload_evidence(client, tmp_m4_tok, "QUALIFICATION")
    tmp_mer_no_logo = _must_ok(
        client.command("merchant.apply", {"legalName": "阶段0无Logo公开店铺商家", "qualificationRef": tmp_qual4, "categories": ["GENERAL"]}, tmp_m4_tok),
        "tmp_mer_no_logo_apply",
    )
    _must_ok(
        client.command(
            "merchant.review",
            {"merchantId": tmp_mer_no_logo["id"], "approve": True, "reason": "通过", "payeeRef": f"p0-payee-{uuid.uuid4().hex[:8]}", "sellerType": "MERCHANT"},
            reviewer.token,
        ),
        "tmp_mer_no_logo_approve",
    )
    tmp_no_logo_shop = _must_ok(
        client.request("GET", f"/api/shops/{tmp_mer_no_logo['id']}"),
        "tmp_mer_no_logo_public_shop",
    )
    if tmp_no_logo_shop.get("logoRef"):
        raise RuntimeError(f"夹具构造失败：无 Logo 商家 {tmp_mer_no_logo['id']} 意外包含 logoRef={tmp_no_logo_shop.get('logoRef')!r}")

    ids = {
        "merchant_x_id": merchant_x_id,
        "merchant_y_id": merchant_y_id,
        "merchant_rejected_id": tmp_mer["id"],
        "merchant_applied_id": tmp_mer_applied["id"],
        "merchant_suspend_target_id": tmp_mer_active["id"],
        "merchant_no_logo_id": tmp_mer_no_logo["id"],
        "storefront_x_id": merchant_x_id,
        "pickup_point_x_id": pickup_point_x_id,
        "supplier_x_id": supplier_x_id,
        "supplier_b_id": supplier_b_id,
        "supplier_b_api_key": sup_b_key_view["apiKey"],
        "published_clearance_id": published_clearance["id"],
        "published_wholesale_id": published_wholesale["id"],
        "offer_editable_id": offer_editable["id"],
        "offer_revise_target_id": offer_revise_target["id"],
        "lot_pending_id": lot_pending["id"],
        "lot_suspend_revise_id": lot_suspend_revise["id"],
        "mixed_x_id": mixed_x["id"],
        "inventory_x_id": offer_editable["id"],
        "mx_prod_img": mx_prod_img,
        "mx_qual_img": mx_qual_img,
        "tmp_qual": tmp_qual,
        "buyer_a_order_paid_id": ord_for_ship["id"],
        "buyer_a_order_paid_line_id": ord_for_ship["lines"][0]["lineId"],
        "buyer_b_order_id": buyer_b_order["id"],
        "buyer_b_profile_id": buyer_b_profile["id"],
        "quote_for_place_id": quote_for_place["id"],
        "order_for_cancel_id": order_for_cancel["id"],
        "order_for_pay_create_id": order_for_pay_create["id"],
        "pay_test_pending_id": pay_test_pending["id"],
        "order_bank_close_id": order_bank_close["id"],
        "pay_bank_close_id": pay_bank_close["id"],
        "order_bank_claim_id": order_bank_claim["id"],
        "seeded_bank_voucher_id": vouchers_plat[0]["id"] if vouchers_plat else "",
        "seeded_bank_payment_id": samples.get("pendingBankPaymentId", ""),
        "pay_wx_pending_id": pay_wx_pending["id"],
        "pay_wx_closing_id": pay_wx_closing["id"],
        "ship_for_receive_id": ship_for_receive["id"],
        "ship_pickup_seeded_id": samples.get("readyPickupShipmentId", ship_pickup_extra["id"]),
        "ship_pickup_seeded_code": samples.get("readyPickupCode", pickup_extra_code),
        "ship_pickup_extra_id": ship_pickup_extra["id"],
        "ship_pickup_extra_code": pickup_extra_code,
        "dispatch_a_id": samples.get("pendingDropshipDispatchId", ""),
        "dispatch_b_id": dispatch_b_id,
        "dispatch_b_line_id": ord_drop_b["lines"][0]["lineId"],
        "wx_ship_sync_id": wx_ship_sync_id,
        "buyer_a_as_ev": buyer_a_as_ev,
        "buyer_a_pay_ev": buyer_a_pay_ev,
        "ord_as_open_id": ord_as_open["id"],
        "ord_as_open_line_id": as_line,
        "as_applied_review_id": as_applied_review["id"],
        "as_applied_withdraw_id": as_applied_withdraw["id"],
        "as_rejected_id": as_rejected["id"],
        "as_disputed_id": as_disputed["id"],
        "as_ret_req_id": as_ret_req["id"],
        "as_ret_transit_id": as_ret_transit["id"],
        "as_for_ref_req_id": as_for_ref_req["id"],
        "refund_for_confirm_id": refund_for_confirm["id"],
        "refund_for_cancel_id": refund_for_cancel["id"],
        "refund_wx_id": refund_wx["id"],
        "buyer_a_inv_profile_id": samples["buyerInvoiceProfileId"],
        "inv_prof_del_id": inv_prof_del["id"],
        "ord_inv_req_id": ord_inv_req["id"],
        "inv_issue_req_id": inv_issue_req["id"],
        "inv_reject_req_id": inv_reject_req["id"],
        "inv_red_req_id": inv_red_req["id"],
        "fin_inv_pdf": fin_inv_pdf,
        "fin_issue_pdf": fin_issue_pdf,
        "fin_red_pdf": fin_red_pdf,
        "quote_req_id": quote_req["id"],
        "quote_issued_id": quote_issued["id"],
        "quote_withdraw_id": quote_withdraw["id"],
        "apt_reply_id": apt_reply["id"],
        "apt_cancel_id": apt_cancel["id"],
        "custom_role_mx_id": custom_role_mx["id"],
        "custom_binding_mx_id": custom_binding_mx["id"],
        "reconciliation_id": recon["id"],
        "review_mx_id": reviews_mx[0]["id"] if reviews_mx else "",
        "inbox_a_id": inbox_a[0]["id"] if inbox_a else "",
        "inbox_b_id": inbox_b[0]["id"] if inbox_b else "",
        "audit_id": audit_list[0]["id"] if audit_list else "",
        "outbox_id": outbox_list[0]["id"] if outbox_list else "",
        "category_code": "GENERAL",
    }

    meta = {
        "lot_pending_version": lot_pending["version"],
        "lot_suspend_revise_version": lot_suspend_revise["version"],
        "offer_editable_version": offer_editable["version"],
        "offer_revise_target_version": offer_revise_target["version"],
        "cart_a_version": -1,
        "inv_x_version": 0,
        "pay_test_amount": pay_test_pending["amountCents"],
        "pay_test_payee": pay_test_pending["payeeRef"],
        "order_bank_claim_amount": order_bank_claim["totalCents"],
        "order_bank_claim_payee": order_bank_claim["payeeRef"],
        "refund_confirm_amount": refund_for_confirm["amountCents"],
        "refund_wx_amount": refund_wx["amountCents"],
        "inv_red_amount": inv_red_req["amountCents"],
        "seeded_bank_voucher_amount": order_bank_claim["totalCents"],
        "seeded_bank_voucher_payee": order_bank_claim["payeeRef"],
        "dispatch_a_line_id": "",
        "delivery_a": delivery_a,
        "pickup_delivery_a": pickup_delivery_a,
    }

    # 读取 seeded 派单明细行 ID 和 seeded 银行支付单金额
    if ids["dispatch_a_id"]:
        d_a = _must_ok(client.request("GET", f"/api/resources/dispatches/{ids['dispatch_a_id']}", token=supplier_a.token), "disp_a")
        if d_a.get("lines"):
            meta["dispatch_a_line_id"] = d_a["lines"][0]["lineId"]
    if ids["seeded_bank_payment_id"]:
        bp = _must_ok(client.request("GET", f"/api/resources/payments/{ids['seeded_bank_payment_id']}", token=finance.token), "bp")
        meta["seeded_bank_voucher_amount"] = bp["amountCents"]
        meta["seeded_bank_voucher_payee"] = bp["payeeRef"]

    # 补充真实双人复核、双角色冲突及多分支夹具
    from fixtures_extra import build_extra_fixtures

    build_extra_fixtures(
        client,
        principals,
        ids,
        meta,
        must_ok=_must_ok,
        register_fn=_register,
        hydrate_fn=_hydrate_principal,
        upload_ev_fn=_upload_evidence,
        place_paid_fn=_place_paid_order,
        future_iso_fn=_future_iso,
    )

    # 在全部前置下单与额外夹具构造完毕后，采集最新的进货车版本与库存版本（避免 INVENTORY_ADJUST 409）
    cart_a_view = _must_ok(client.request("GET", "/api/cart", token=buyer_a.token), "cart_a_view_latest")
    inv_x_view = _must_ok(client.request("GET", f"/api/resources/inventory/{offer_editable['id']}", token=seller_x.token), "inv_x_view_latest")
    meta["cart_a_version"] = int(cart_a_view.get("version", -1))
    meta["inv_x_version"] = int(inv_x_view.get("version", 0))

    victim_markers = [
        "13857108801",
        "文三路259号私密仓库888号",
        "陈店长专属收货人",
        "91330100MA27P00001",
        pickup_extra_code,
        ids["ship_pickup_seeded_code"],
        sup_b_key_view["apiKey"],
    ]

    fixtures = AccessFixtures(
        client=client,
        principals=principals,
        ids=ids,
        meta=meta,
        resource_owners={},
        victim_markers=[m for m in victim_markers if m],
    )

    # 注册权威资源归属表（供 IDOR 自检与防假绿校验）
    fixtures.register_owner("orders", ids["buyer_a_order_paid_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("orders", ids["buyer_b_order_id"], owner_user_id=buyer_b.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("merchants", merchant_x_id, owner_user_id=seller_x.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("storefronts", ids["storefront_x_id"], owner_user_id=seller_x.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("pickupPoints", ids["pickup_point_x_id"], owner_user_id=seller_x.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("suppliers", supplier_x_id, merchant_id=merchant_x_id, supplier_id=supplier_x_id)
    fixtures.register_owner("categories", "GENERAL")
    fixtures.register_owner("reviews", ids["review_mx_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("roles", ids["custom_role_mx_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("roles", ids["custom_role_plat_id"])
    fixtures.register_owner("roleBindings", ids["custom_binding_mx_id"], owner_user_id=ful_uid, merchant_id=merchant_x_id)
    fixtures.register_owner("roleBindings", ids["custom_binding_plat_id"], owner_user_id=support.user_id)
    fixtures.register_owner("listings", ids["offer_editable_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("listings", ids["published_clearance_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("lots", ids["published_clearance_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("offers", ids["offer_editable_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("mixed", ids["mixed_x_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("inventory", ids["inventory_x_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("quotes", ids["quote_req_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("appointments", ids["apt_reply_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("payments", ids["pay_test_pending_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("vouchers", ids["seeded_bank_voucher_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("refunds", ids["refund_for_confirm_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("shipments", ids["ship_for_receive_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("shipments", ids["ship_pickup_extra_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("shipments", ids["ship_pickup_seeded_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("shipments", ids["ship_drop_a_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id, supplier_id=supplier_x_id)
    fixtures.register_owner("merchants", merchant_y_id, owner_user_id=seller_y.user_id, merchant_id=merchant_y_id)
    fixtures.register_owner("merchants", ids["merchant_no_logo_id"], owner_user_id=tmp_m4_uid, merchant_id=ids["merchant_no_logo_id"])
    fixtures.register_owner("storefronts", ids["merchant_no_logo_id"], owner_user_id=tmp_m4_uid, merchant_id=ids["merchant_no_logo_id"])
    fixtures.register_owner("dispatches", ids["dispatch_a_id"], merchant_id=merchant_x_id, supplier_id=supplier_x_id)
    fixtures.register_owner("wechatShipping", ids["wx_ship_sync_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("aftersales", ids["as_applied_review_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("invoiceProfiles", ids["buyer_a_inv_profile_id"], owner_user_id=buyer_a.user_id)
    fixtures.register_owner("invoiceProfiles", ids["buyer_b_profile_id"], owner_user_id=buyer_b.user_id)
    fixtures.register_owner("invoices", ids["inv_issue_req_id"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("reconciliation", ids["reconciliation_id"], merchant_id=merchant_x_id)
    fixtures.register_owner("inbox", ids["inbox_a_id"], owner_user_id=buyer_a.user_id)
    fixtures.register_owner("inbox", ids["inbox_b_id"], owner_user_id=buyer_b.user_id)
    fixtures.register_owner("audit", ids["audit_id"])
    fixtures.register_owner("outbox", ids["outbox_id"])
    fixtures.register_owner("evidence", ids["buyer_a_pay_ev"], owner_user_id=buyer_a.user_id)
    fixtures.register_owner("evidence", ids["buyer_a_as_ev"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("evidence", ids["buyer_a_unlinked_as_ev"], owner_user_id=buyer_a.user_id)
    fixtures.register_owner("evidence", ids["fin_inv_pdf"], owner_user_id=buyer_a.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("evidence", ids["unlinked_inv_pdf"], owner_user_id=finance.user_id)
    fixtures.register_owner("evidence", ids["mx_qual_img"], owner_user_id=seller_x.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("evidence", ids["mx_prod_img"], owner_user_id=seller_x.user_id, merchant_id=merchant_x_id)
    fixtures.register_owner("evidence", ids["plat_wh_receipt_ev"], owner_user_id=support.user_id)

    return fixtures
