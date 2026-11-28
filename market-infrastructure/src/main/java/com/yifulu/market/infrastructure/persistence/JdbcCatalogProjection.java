package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.inventory.*;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.*;
import java.sql.*;

/** Maintains the catalog projection on the snapshot writer's transaction connection. */
final class JdbcCatalogProjection {
    private JdbcCatalogProjection() {
    }

    static void sync(Connection connection, ReadRepository related, Aggregate a) throws SQLException {
        if (a instanceof Merchant m) {
            try (var p = connection
                    .prepareStatement("UPDATE catalog_projection SET merchant_state=? WHERE merchant_id=?")) {
                p.setString(1, m.state());
                p.setString(2, m.id());
                p.executeUpdate();
            }
        } else if (a instanceof InventoryItem inv) {
            try (var p = connection
                    .prepareStatement("UPDATE catalog_projection SET available_qty=? WHERE listing_id=?")) {
                p.setInt(1, inv.available());
                p.setString(2, inv.id());
                p.executeUpdate();
            }
        } else if (a instanceof ClearanceLot lot) {
            try (var p = connection.prepareStatement(
                    "UPDATE catalog_projection SET category=?,sale_mode=?,price_cents=?,expires_at_ms=?,title=? WHERE listing_id=?")) {
                p.setString(1, lot.category());
                p.setString(2, lot.saleMode());
                p.setLong(3, lot.unitOrLotPriceCents());
                p.setLong(4, lot.expiresAt().toEpochMilli());
                p.setString(5, lot.title());
                p.setString(6, lot.id());
                p.executeUpdate();
            }
        } else if (a instanceof WholesaleOffer off) {
            try (var p = connection.prepareStatement(
                    "UPDATE catalog_projection SET category=?,spu_id=?,sku_code=?,price_cents=?,title=? WHERE listing_id=?")) {
                p.setString(1, off.category());
                p.setString(2, off.spuId());
                p.setString(3, off.skuCode());
                p.setLong(4, off.tiers().get(0).unitPriceCents());
                p.setString(5, off.title());
                p.setString(6, off.id());
                p.executeUpdate();
            }
        } else if (a instanceof Listing l) {
            String merchantState = related.find(Merchant.class, l.merchantId()).map(Merchant::state).orElse("");
            int avail = related.find(InventoryItem.class, l.targetId()).map(InventoryItem::available).orElse(0);
            String category = "", spuId = "", skuCode = "", saleMode = "", title = "";
            long priceCents = 0;
            Long expiresAtMs = null;
            if (l.scene().equals("CLEARANCE")) {
                var lotOpt = related.find(ClearanceLot.class, l.targetId());
                if (lotOpt.isPresent()) {
                    var lot = lotOpt.get();
                    category = lot.category();
                    saleMode = lot.saleMode();
                    priceCents = lot.unitOrLotPriceCents();
                    expiresAtMs = lot.expiresAt().toEpochMilli();
                    title = lot.title();
                }
            } else {
                var offOpt = related.find(WholesaleOffer.class, l.targetId());
                if (offOpt.isPresent()) {
                    var off = offOpt.get();
                    category = off.category();
                    spuId = off.spuId();
                    skuCode = off.skuCode();
                    priceCents = off.tiers().get(0).unitPriceCents();
                    title = off.title();
                }
            }
            String upsert = "INSERT INTO catalog_projection(listing_id,scene,merchant_id,category,spu_id,"
                    + "sku_code,sale_mode,price_cents,available_qty,listing_state,merchant_state,expires_at_ms,"
                    + "title) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE scene=VALUES(scene),"
                    + "merchant_id=VALUES(merchant_id),category=VALUES(category),spu_id=VALUES(spu_id),"
                    + "sku_code=VALUES(sku_code),sale_mode=VALUES(sale_mode),price_cents=VALUES(price_cents),"
                    + "listing_state=VALUES(listing_state),expires_at_ms=VALUES(expires_at_ms),"
                    + "title=VALUES(title)";
            try (var p = connection.prepareStatement(upsert)) {
                p.setString(1, l.id());
                p.setString(2, l.scene());
                p.setString(3, l.merchantId());
                p.setString(4, category);
                p.setString(5, spuId);
                p.setString(6, skuCode);
                p.setString(7, saleMode);
                p.setLong(8, priceCents);
                p.setInt(9, avail);
                p.setString(10, l.state());
                p.setString(11, merchantState);
                if (expiresAtMs == null)
                    p.setNull(12, Types.BIGINT);
                else
                    p.setLong(12, expiresAtMs);
                p.setString(13, title);
                p.executeUpdate();
            }
        }
    }
}
