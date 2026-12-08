#!/usr/bin/env python3
"""多角色沙箱世界初始化（World Bootstrap）。

基于随机种子确定性初始化：
- 角色：平台管理员(root)、审核员(reviewer)、双财务(finance1/finance2)、自营商家(seller_self)、
  普通工厂商家(seller_other)、代发供应商操作员(supplier_user)、买家 A/B(buyer_a/buyer_b)、
  可撤权/禁用的临时审核账号(temp_staff)；
- 商品与库存：整批清仓(TAKE_ALL)、按件清仓(PIECE)、批发多规格阶梯商品×2、代发批发商品、普通商家商品；
- 直营自提网点×2、买家发票抬头、各类可复用举证材料（避免重复上传触发限流）。
"""

from __future__ import annotations

import base64
import datetime as dt
import random
from dataclasses import dataclass, field
from typing import Any

from .http_client import HttpClient

# 合法 1x1 PNG 与极简合法 PDF，用于沙箱证据上传
SAMPLE_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII="
)
SAMPLE_PDF_B64 = base64.b64encode(
    b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
).decode("ascii")

INVOICE_PDF_POOL_SIZE = 16
RED_INVOICE_PDF_POOL_SIZE = 10


def _make_unique_pdf_b64(tag: str) -> str:
    """生成带唯一注释字节的极简合法 PDF，确保跨发票与跨种子 SHA-256 永不冲突。"""
    raw = f"%PDF-1.4\n% {tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n".encode("ascii")
    return base64.b64encode(raw).decode("ascii")


@dataclass
class ActorAccount:
    """测试世界中的一个具名角色账号。"""

    alias: str
    login: str
    password: str
    user_id: str
    token: str
    enabled: bool = True
    roles: list[str] = field(default_factory=list)


@dataclass
class ListingFixture:
    """初始化阶段创建并上架的商品目录与库存基线信息。"""

    alias: str
    listing_id: str
    target_id: str
    stock_id: str
    merchant_id: str
    seller_alias: str
    scene: str  # CLEARANCE / WHOLESALE
    sale_mode: str  # TAKE_ALL / PIECE / WHOLESALE
    fulfillment_mode: str  # COMPANY_WAREHOUSE / SUPPLIER_DROPSHIP
    delivery_methods: list[str]
    min_order_qty: int
    purchase_step: int
    initial_on_hand: int
    version: int
    supplier_id: str = ""


@dataclass
class WorldContext:
    """黑盒测试世界的初始夹具上下文（所有 ID 均来自真实 HTTP 响应）。"""

    seed: int
    namespace: str
    actors: dict[str, ActorAccount]
    merchants: dict[str, dict[str, Any]]
    pickup_points: dict[str, dict[str, Any]]
    suppliers: dict[str, dict[str, Any]]
    listings: dict[str, ListingFixture]
    evidence: dict[str, str]
    invoice_profiles: dict[str, str]
    take_all_listing_ids: set[str]
    tracked_stock_ids: set[str]
    future_iso: str

    def token(self, alias: str) -> str:
        return self.actors[alias].token

    def user_id(self, alias: str) -> str:
        return self.actors[alias].user_id


def _must_ok(res, label: str) -> dict[str, Any]:
    if not res.ok:
        raise RuntimeError(
            f"初始化步骤失败 [{label}] -> HTTP {res.status} ({res.error_code}): {res.raw_text[:500]}"
        )
    if isinstance(res.data, dict):
        return res.data
    return {"value": res.data}


def bootstrap_world(
    client: HttpClient,
    seed: int,
    admin_login: str,
    admin_password: str,
    namespace: str = "",
) -> WorldContext:
    """通过纯 HTTP 接口初始化完整的多角色、多板块业务世界。"""
    rng = random.Random(seed ^ 0x5F3759DF)
    ns = namespace or f"s{seed}"
    key_seq = 0

    def next_key(tag: str) -> str:
        nonlocal key_seq
        key_seq += 1
        return f"boot-{ns}-{tag}-{key_seq:04d}"

    def cmd(name: str, payload: dict[str, Any], actor_token: str, tag: str) -> dict[str, Any]:
        return _must_ok(client.command(name, payload, actor_token, next_key(tag)), f"{name}:{tag}")

    # 1. 管理员登录
    root_login = _must_ok(
        client.request("POST", "/api/auth/login", {"login": admin_login, "password": admin_password}),
        "admin.login",
    )
    actors: dict[str, ActorAccount] = {
        "root": ActorAccount(
            alias="root",
            login=admin_login,
            password=admin_password,
            user_id=root_login["userId"],
            token=root_login["token"],
            roles=list(root_login.get("platformRoles") or ["ADMIN"]),
        )
    }

    # 2. 注册多角色账号（确定性用户名与密码）
    role_specs = [
        ("reviewer", ["REVIEWER"]),
        ("finance1", ["FINANCE"]),
        ("finance2", ["FINANCE"]),
        ("temp_staff", ["REVIEWER"]),
        ("seller_self", []),
        ("seller_other", []),
        ("supplier_user", []),
        ("buyer_a", []),
        ("buyer_b", []),
    ]
    for alias, platform_roles in role_specs:
        login_name = f"fz_{ns}_{alias}"
        pwd = f"FzPwd!{rng.randrange(10**12, 10**13)}"
        reg = _must_ok(
            client.request("POST", "/api/auth/register", {"login": login_name, "password": pwd}),
            f"register:{alias}",
        )
        if platform_roles:
            cmd("platform.roles", {"userId": reg["userId"], "roles": platform_roles}, actors["root"].token, f"role-{alias}")
        actors[alias] = ActorAccount(
            alias=alias,
            login=login_name,
            password=pwd,
            user_id=reg["userId"],
            token=reg["token"],
            roles=list(platform_roles),
        )

    # 3. 上传可复用举证材料
    evidence: dict[str, str] = {}
    evidence["qual_self"] = cmd(
        "evidence.upload",
        {"mediaType": "image/png", "base64": SAMPLE_PNG_B64, "purpose": "QUALIFICATION"},
        actors["seller_self"].token,
        "ev-q-self",
    )["id"]
    evidence["prod_self"] = cmd(
        "evidence.upload",
        {"mediaType": "image/png", "base64": SAMPLE_PNG_B64, "purpose": "PRODUCT"},
        actors["seller_self"].token,
        "ev-p-self",
    )["id"]
    evidence["qual_other"] = cmd(
        "evidence.upload",
        {"mediaType": "image/png", "base64": SAMPLE_PNG_B64, "purpose": "QUALIFICATION"},
        actors["seller_other"].token,
        "ev-q-other",
    )["id"]
    evidence["prod_other"] = cmd(
        "evidence.upload",
        {"mediaType": "image/png", "base64": SAMPLE_PNG_B64, "purpose": "PRODUCT"},
        actors["seller_other"].token,
        "ev-p-other",
    )["id"]
    for buyer_alias in ("buyer_a", "buyer_b"):
        evidence[f"pay_{buyer_alias}"] = cmd(
            "evidence.upload",
            {"mediaType": "image/png", "base64": SAMPLE_PNG_B64, "purpose": "PAYMENT"},
            actors[buyer_alias].token,
            f"ev-pay-{buyer_alias}",
        )["id"]
        evidence[f"as_{buyer_alias}"] = cmd(
            "evidence.upload",
            {"mediaType": "image/png", "base64": SAMPLE_PNG_B64, "purpose": "AFTERSALES"},
            actors[buyer_alias].token,
            f"ev-as-{buyer_alias}",
        )["id"]
    # 为每张发票/红冲预上传独立且内容 SHA-256 唯一的 PDF 凭证池，满足 InvoiceDocumentBindings 独占认领约束
    for i in range(INVOICE_PDF_POOL_SIZE):
        evidence[f"invoice_pdf_{i}"] = cmd(
            "evidence.upload",
            {
                "mediaType": "application/pdf",
                "base64": _make_unique_pdf_b64(f"{ns}-blue-{i}"),
                "purpose": "INVOICE",
            },
            actors["finance1"].token,
            f"ev-inv-pdf-{i}",
        )["id"]
    for i in range(RED_INVOICE_PDF_POOL_SIZE):
        evidence[f"red_invoice_pdf_{i}"] = cmd(
            "evidence.upload",
            {
                "mediaType": "application/pdf",
                "base64": _make_unique_pdf_b64(f"{ns}-red-{i}"),
                "purpose": "INVOICE",
            },
            actors["finance2"].token,
            f"ev-red-pdf-{i}",
        )["id"]
    evidence["invoice_pdf"] = evidence["invoice_pdf_0"]
    evidence["red_invoice_pdf"] = evidence["red_invoice_pdf_0"]

    # 4. 商家准入：自营商家 + 普通工厂商家
    m_self = cmd(
        "merchant.apply",
        {
            "legalName": f"自营主仓商家-{ns}",
            "qualificationRef": evidence["qual_self"],
            "categories": ["GENERAL", "EQUIPMENT", "PACKAGING"],
        },
        actors["seller_self"].token,
        "m-apply-self",
    )
    m_self = cmd(
        "merchant.review",
        {
            "merchantId": m_self["id"],
            "approve": True,
            "reason": "沙箱自营准入通过",
            "payeeRef": f"payee-self-{ns}",
            "sellerType": "SELF_OPERATED",
        },
        actors["reviewer"].token,
        "m-rev-self",
    )
    m_other = cmd(
        "merchant.apply",
        {
            "legalName": f"普通合作工厂-{ns}",
            "qualificationRef": evidence["qual_other"],
            "categories": ["GENERAL", "PACKAGING"],
        },
        actors["seller_other"].token,
        "m-apply-other",
    )
    m_other = cmd(
        "merchant.review",
        {
            "merchantId": m_other["id"],
            "approve": True,
            "reason": "沙箱普通商家准入通过",
            "payeeRef": f"payee-other-{ns}",
            "sellerType": "FACTORY",
        },
        actors["reviewer"].token,
        "m-rev-other",
    )
    merchants = {"seller_self": m_self, "seller_other": m_other}

    # 5. 直营自提点（自营商家）与代发供应商
    pp1 = cmd(
        "merchant.pickupPointCreate",
        {
            "merchantId": m_self["id"],
            "name": "九堡直营一号仓",
            "address": "杭州市上城区九堡镇测试大道1号",
            "contactPhone": "0571-88001001",
            "businessHours": "08:30-18:30",
        },
        actors["seller_self"].token,
        "pp-1",
    )
    pp2 = cmd(
        "merchant.pickupPointCreate",
        {
            "merchantId": m_self["id"],
            "name": "城西直营二号仓",
            "address": "杭州市西湖区测试路2号",
            "contactPhone": "0571-88001002",
            "businessHours": "09:00-18:00",
        },
        actors["seller_self"].token,
        "pp-2",
    )
    pickup_points = {"pp1": pp1, "pp2": pp2}

    sup_a = cmd(
        "supplier.create",
        {
            "merchantId": m_self["id"],
            "name": f"义乌代发一厂-{ns}",
            "contactName": "陈厂长",
            "contactPhone": "13900008801",
            "note": "状态模糊测试代发供应商",
        },
        actors["seller_self"].token,
        "sup-a",
    )
    cmd(
        "supplier.setMembers",
        {"supplierId": sup_a["id"], "memberUserIds": [actors["supplier_user"].user_id]},
        actors["seller_self"].token,
        "sup-a-members",
    )
    suppliers = {"sup_a": sup_a}

    # 6. 买家发票抬头
    invoice_profiles: dict[str, str] = {}
    for buyer_alias, tax_suffix in (("buyer_a", "1001"), ("buyer_b", "2002")):
        prof = cmd(
            "invoice.profileSave",
            {
                "invoiceType": "NORMAL",
                "buyerKind": "ENTERPRISE",
                "title": f"测试采购商-{buyer_alias}-{ns}",
                "taxId": f"91330100MA27X{tax_suffix}",
                "email": f"{buyer_alias}@fuzzer.local",
            },
            actors[buyer_alias].token,
            f"inv-prof-{buyer_alias}",
        )
        invoice_profiles[buyer_alias] = prof["id"]

    # 7. 初始化多板块商品与审核上架
    # 使用相对当前 UTC 未来 3 天的有效期，确保测试全程不过期
    future_iso = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=3)).replace(microsecond=0).isoformat().replace(
        "+00:00", "Z"
    )
    disclosure_self = {
        "condition": "USED_EQUIPMENT",
        "defects": "表面轻微使用痕迹，功能完好",
        "manufactureYear": 2022,
        "publicLocation": "浙江杭州",
        "images": [evidence["prod_self"]],
        "handoverTerms": "现场或物流核验交付",
        "afterSalesTerms": "按平台规则处理售后",
        "policyVersion": "fz-v1",
    }

    listings: dict[str, ListingFixture] = {}
    take_all_ids: set[str] = set()
    tracked_stock_ids: set[str] = set()

    def register_listing(
        alias: str,
        target_obj: dict[str, Any],
        seller_alias: str,
        scene: str,
        sale_mode: str,
        fulfillment_mode: str,
        delivery_methods: list[str],
        min_order_qty: int,
        purchase_step: int,
        initial_on_hand: int,
        supplier_id: str = "",
    ) -> None:
        listing_id = target_obj["id"]
        reviewed = cmd(
            "listing.review",
            {
                "listingId": listing_id,
                "expectedContentVersion": target_obj["version"],
                "approve": True,
                "reason": "沙箱商品初审通过",
            },
            actors["reviewer"].token,
            f"rev-{alias}",
        )
        stock_id = reviewed.get("stockId") or listing_id
        fixture = ListingFixture(
            alias=alias,
            listing_id=listing_id,
            target_id=reviewed.get("targetId") or listing_id,
            stock_id=stock_id,
            merchant_id=target_obj["merchantId"],
            seller_alias=seller_alias,
            scene=scene,
            sale_mode=sale_mode,
            fulfillment_mode=fulfillment_mode,
            delivery_methods=delivery_methods,
            min_order_qty=min_order_qty,
            purchase_step=purchase_step,
            initial_on_hand=initial_on_hand,
            version=int(target_obj["version"]),
            supplier_id=supplier_id,
        )
        listings[alias] = fixture
        tracked_stock_ids.add(stock_id)
        if sale_mode == "TAKE_ALL":
            take_all_ids.add(listing_id)

    # 7.1 清仓整批 TAKE_ALL（自营，支持快递+自提，库存=1）
    lot_take_all = cmd(
        "clearance.create",
        {
            "merchantId": m_self["id"],
            "title": f"整批清仓冷链机组-{ns}",
            "category": "EQUIPMENT",
            "saleMode": "TAKE_ALL",
            "assets": [{"assetRef": f"asset-ta-{ns}", "name": "商用冷柜", "quantity": 6, "unit": "台"}],
            "priceCents": 180000,
            "negotiable": False,
            "disclosure": disclosure_self,
            "deliveryMethods": ["SHIP", "PICKUP"],
            "deliveryFeeCents": 2000,
            "expiresAt": future_iso,
        },
        actors["seller_self"].token,
        "lot-take-all",
    )
    register_listing(
        "lot_take_all",
        lot_take_all,
        "seller_self",
        "CLEARANCE",
        "TAKE_ALL",
        "COMPANY_WAREHOUSE",
        ["SHIP", "PICKUP"],
        1,
        1,
        1,
    )

    # 7.2 清仓按件 PIECE（自营，支持快递+自提，库存=8）
    lot_piece = cmd(
        "clearance.create",
        {
            "merchantId": m_self["id"],
            "title": f"按件清仓货架-{ns}",
            "category": "EQUIPMENT",
            "saleMode": "PIECE",
            "assets": [{"assetRef": f"asset-pc-{ns}", "name": "重型货架", "quantity": 8, "unit": "组"}],
            "priceCents": 25000,
            "negotiable": False,
            "disclosure": disclosure_self,
            "deliveryMethods": ["SHIP", "PICKUP"],
            "deliveryFeeCents": 1500,
            "expiresAt": future_iso,
        },
        actors["seller_self"].token,
        "lot-piece",
    )
    register_listing(
        "lot_piece",
        lot_piece,
        "seller_self",
        "CLEARANCE",
        "PIECE",
        "COMPANY_WAREHOUSE",
        ["SHIP", "PICKUP"],
        1,
        1,
        8,
    )

    # 7.3 批发多规格阶梯商品 SKU-1（自营，支持快递+自提，库存=120）
    offer_ws1 = cmd(
        "wholesale.create",
        {
            "merchantId": m_self["id"],
            "spuId": f"spu-ws-{ns}",
            "skuCode": f"sku-ws1-{ns}",
            "title": f"自营阶梯打包箱A-{ns}",
            "category": "PACKAGING",
            "unit": "件",
            "minOrderQty": 10,
            "purchaseStep": 5,
            "tiers": [{"threshold": 1, "unitPriceCents": 1000}, {"threshold": 30, "unitPriceCents": 850}],
            "mixedGroupId": "",
            "deliveryMethods": ["SHIP", "PICKUP"],
            "deliveryFeeCents": 500,
            "description": "10件起批，每步5件，30件享阶梯价",
            "images": [evidence["prod_self"]],
            "stock": 120,
            "specs": {"规格": "大号"},
        },
        actors["seller_self"].token,
        "ws-1",
    )
    register_listing(
        "offer_ws1",
        offer_ws1,
        "seller_self",
        "WHOLESALE",
        "WHOLESALE",
        "COMPANY_WAREHOUSE",
        ["SHIP", "PICKUP"],
        10,
        5,
        120,
    )

    # 7.4 批发多规格阶梯商品 SKU-2（自营，快递，库存=90）
    offer_ws2 = cmd(
        "wholesale.create",
        {
            "merchantId": m_self["id"],
            "spuId": f"spu-ws-{ns}",
            "skuCode": f"sku-ws2-{ns}",
            "title": f"自营阶梯胶带B-{ns}",
            "category": "PACKAGING",
            "unit": "卷",
            "minOrderQty": 5,
            "purchaseStep": 5,
            "tiers": [{"threshold": 1, "unitPriceCents": 600}, {"threshold": 20, "unitPriceCents": 500}],
            "mixedGroupId": "",
            "deliveryMethods": ["SHIP"],
            "deliveryFeeCents": 300,
            "description": "5卷起批，20卷阶梯优惠",
            "images": [evidence["prod_self"]],
            "stock": 90,
            "specs": {"规格": "加厚"},
        },
        actors["seller_self"].token,
        "ws-2",
    )
    register_listing(
        "offer_ws2",
        offer_ws2,
        "seller_self",
        "WHOLESALE",
        "WHOLESALE",
        "COMPANY_WAREHOUSE",
        ["SHIP"],
        5,
        5,
        90,
    )

    # 7.5 代发批发商品（自营商家委托 sup_a 代发，库存=60）
    offer_drop = cmd(
        "wholesale.create",
        {
            "merchantId": m_self["id"],
            "spuId": f"spu-drop-{ns}",
            "skuCode": f"sku-drop-{ns}",
            "title": f"工厂代发日用百货-{ns}",
            "category": "GENERAL",
            "unit": "箱",
            "minOrderQty": 2,
            "purchaseStep": 1,
            "tiers": [{"threshold": 1, "unitPriceCents": 1800}, {"threshold": 10, "unitPriceCents": 1600}],
            "mixedGroupId": "",
            "deliveryMethods": ["SHIP"],
            "deliveryFeeCents": 0,
            "description": "代发直发商品",
            "images": [evidence["prod_self"]],
            "stock": 60,
            "specs": {"发货": "代发直发"},
            "fulfillmentMode": "SUPPLIER_DROPSHIP",
            "supplierId": sup_a["id"],
            "supplierSkuCode": f"SUP-SKU-{ns}",
            "supplierCostCents": 1100,
        },
        actors["seller_self"].token,
        "ws-drop",
    )
    register_listing(
        "offer_drop",
        offer_drop,
        "seller_self",
        "WHOLESALE",
        "WHOLESALE",
        "SUPPLIER_DROPSHIP",
        ["SHIP"],
        2,
        1,
        60,
        supplier_id=sup_a["id"],
    )

    # 7.6 普通商家批发商品（seller_other，用于跨商家越权对照，库存=60）
    offer_other = cmd(
        "wholesale.create",
        {
            "merchantId": m_other["id"],
            "spuId": f"spu-other-{ns}",
            "skuCode": f"sku-other-{ns}",
            "title": f"普通合作工厂纸箱-{ns}",
            "category": "GENERAL",
            "unit": "捆",
            "minOrderQty": 5,
            "purchaseStep": 5,
            "tiers": [{"threshold": 1, "unitPriceCents": 1200}],
            "mixedGroupId": "",
            "deliveryMethods": ["SHIP"],
            "deliveryFeeCents": 400,
            "description": "普通工厂商家商品",
            "images": [evidence["prod_other"]],
            "stock": 60,
            "specs": {"规格": "标准"},
        },
        actors["seller_other"].token,
        "ws-other",
    )
    register_listing(
        "offer_other",
        offer_other,
        "seller_other",
        "WHOLESALE",
        "WHOLESALE",
        "COMPANY_WAREHOUSE",
        ["SHIP"],
        5,
        5,
        60,
    )

    return WorldContext(
        seed=seed,
        namespace=ns,
        actors=actors,
        merchants=merchants,
        pickup_points=pickup_points,
        suppliers=suppliers,
        listings=listings,
        evidence=evidence,
        invoice_profiles=invoice_profiles,
        take_all_listing_ids=take_all_ids,
        tracked_stock_ids=tracked_stock_ids,
        future_iso=future_iso,
    )
