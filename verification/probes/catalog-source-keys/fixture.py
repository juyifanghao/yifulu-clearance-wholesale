"""Deterministic synthetic projections and their independent aggregate sources."""
import json
import base64
import secrets

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

COLUMNS = ("listing_id", "scene", "merchant_id", "category", "spu_id", "sku_code", "sale_mode",
           "price_cents", "available_qty", "listing_state", "merchant_state", "expires_at_ms", "title")
KEYS = ("stock_id", "target_id")
EXPIRY = 1893456000000  # 2030-01-01 UTC
KID = "catalog-bench"


def key(i):
    return f"k{i:07d}"


def projection(i, count):
    listing = stock = target = key(i)
    if i >= count - 4:
        stock, target = f"s{i:07d}", f"t{i:07d}"
    if i == count - 2:
        # Each source ID collides with a different, unrelated listing primary key.
        stock, target = key(count - 1), key(count - 3)
    wholesale = i % 2 == 0
    return dict(listing_id=listing, scene="WHOLESALE" if wholesale else "CLEARANCE",
                merchant_id=f"m{i % 101:03d}", category="GENERAL",
                spu_id=f"spu{i // 8}" if wholesale else "", sku_code=f"sku{i}" if wholesale else "",
                sale_mode="" if wholesale else "PIECE", price_cents=100 + i % 211,
                available_qty=5 + i % 71, listing_state="PUBLISHED" if i % 11 else "SUSPENDED",
                merchant_state="ACTIVE", expires_at_ms=None if wholesale else EXPIRY,
                title=f"合成商品{i}", stock_id=stock, target_id=target)


def snapshot(kind, obj, state="", cipher=None):
    payload = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    if cipher is not None:
        iv = secrets.token_bytes(12)
        aad = (kind + ":" + obj["id"]).encode()
        ciphertext = cipher.encrypt(iv, payload.encode(), aad)
        def encoded(raw):
            return base64.urlsafe_b64encode(raw).decode().rstrip("=")
        payload = json.dumps(dict(_enc="AES-256-GCM", v=1, kid=KID, iv=encoded(iv),
                                  ct=encoded(ciphertext)), separators=(",", ":"))
    return (kind, obj["id"], obj.get("ownerId", ""), obj["merchantId"], state, obj["version"], payload, 2)


def snapshots(row):
    target_version = 1 + int(row["listing_id"][1:]) % 9
    base = dict(merchantId=row["merchant_id"], version=1)
    listing = dict(base, id=row["listing_id"], targetId=row["target_id"], stockId=row["stock_id"],
                   scene=row["scene"], state=row["listing_state"], contentVersion=target_version,
                   reviewReason="", publishedAt="2024-01-01T00:00:00Z")
    stock = dict(base, id=row["stock_id"], onHand=row["available_qty"] + 2, reserved=2,
                 sold=0, replenishable=row["scene"] == "WHOLESALE")
    item = dict(base, id=row["target_id"], category=row["category"], title=row["title"],
                deliveryMethods=["SHIP"], deliveryFeeCents=0)
    item["version"] = target_version
    if row["scene"] == "WHOLESALE":
        kind = "WholesaleOffer"
        item.update(spuId=row["spu_id"], skuCode=row["sku_code"], unit="件", minOrderQty=1,
                    purchaseStep=1, tiers=[dict(threshold=1, unitPriceCents=row["price_cents"])],
                    mixedGroupId="", description="合成", images=["fixture"])
    else:
        kind = "ClearanceLot"
        item.update(saleMode="PIECE", assets=[dict(assetRef="fixture", name="合成", quantity=1, unit="件")],
                    unitOrLotPriceCents=row["price_cents"], negotiable=False, expiresAt="2030-01-01T00:00:00Z",
                    disclosure=dict(condition="OTHER", defects="合成", publicLocation="合成", images=["fixture"],
                                    handoverTerms="合成", afterSalesTerms="合成", policyVersion="v1"))
    return [snapshot("Listing", listing, row["listing_state"]), snapshot("InventoryItem", stock),
            snapshot(kind, item)]


def merchants(secret):
    cipher = AESGCM(secret)
    for i in range(101):
        ident = f"m{i:03d}"
        yield snapshot("Merchant", dict(id=ident, version=1, merchantId=ident, ownerId="synthetic",
                                        legalName="合成", qualificationRef="fixture", categories=["GENERAL"],
                                        members={}, state="ACTIVE", reason="", payeeRef=ident,
                                        selfOperated=False), "ACTIVE", cipher)
