package com.yifulu.market.infrastructure.dao;

import com.yifulu.market.infrastructure.dao.po.CatalogProjectionPO;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Types;
import java.util.ArrayList;

/** Executes projection writes on the snapshot transaction's connection. */
public final class CatalogProjectionDao {
    private final Connection connection;

    public CatalogProjectionDao(Connection connection) {
        this.connection = connection;
    }

    public void updateMerchantState(String merchantId, String state) throws SQLException {
        var listingIds = new ArrayList<String>();
        try (var query = connection.prepareStatement(
                "SELECT listing_id FROM catalog_projection WHERE merchant_id=? ORDER BY listing_id")) {
            query.setString(1, merchantId);
            try (var rows = query.executeQuery()) {
                while (rows.next()) {
                    listingIds.add(rows.getString(1));
                }
            }
        }
        if (listingIds.isEmpty()) {
            return;
        }
        try (var update = connection.prepareStatement(
                "UPDATE catalog_projection SET merchant_state=? WHERE listing_id=?")) {
            for (String listingId : listingIds) {
                update.setString(1, state);
                update.setString(2, listingId);
                update.addBatch();
            }
            update.executeBatch();
        }
    }

    public void updateAvailableQuantity(String stockId, String merchantId, int availableQty) throws SQLException {
        try (var statement = connection
                .prepareStatement("UPDATE catalog_projection SET available_qty=? WHERE stock_id=? AND merchant_id=?")) {
            statement.setInt(1, availableQty);
            statement.setString(2, stockId);
            statement.setString(3, merchantId);
            statement.executeUpdate();
        }
    }

    public void updateClearance(String targetId, String merchantId, String category, String saleMode, long priceCents,
            long expiresAtMs,
            String title) throws SQLException {
        try (var statement = connection.prepareStatement(
                "UPDATE catalog_projection SET category=?,sale_mode=?,price_cents=?,expires_at_ms=?,title=? WHERE target_id=? AND merchant_id=? AND scene='CLEARANCE'")) {
            statement.setString(1, category);
            statement.setString(2, saleMode);
            statement.setLong(3, priceCents);
            statement.setLong(4, expiresAtMs);
            statement.setString(5, title);
            statement.setString(6, targetId);
            statement.setString(7, merchantId);
            statement.executeUpdate();
        }
    }

    public void updateWholesale(String targetId, String merchantId, String category, String spuId, String skuCode,
            long priceCents,
            String title) throws SQLException {
        try (var statement = connection.prepareStatement(
                "UPDATE catalog_projection SET category=?,spu_id=?,sku_code=?,price_cents=?,title=? WHERE target_id=? AND merchant_id=? AND scene='WHOLESALE'")) {
            statement.setString(1, category);
            statement.setString(2, spuId);
            statement.setString(3, skuCode);
            statement.setLong(4, priceCents);
            statement.setString(5, title);
            statement.setString(6, targetId);
            statement.setString(7, merchantId);
            statement.executeUpdate();
        }
    }

    public void upsert(CatalogProjectionPO row) throws SQLException {
        String upsert = "INSERT INTO catalog_projection(listing_id,scene,merchant_id,category,spu_id,"
                + "sku_code,sale_mode,price_cents,available_qty,listing_state,merchant_state,expires_at_ms,"
                + "title,stock_id,target_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE scene=VALUES(scene),"
                + "available_qty=IF(stock_id=VALUES(stock_id) AND merchant_id=VALUES(merchant_id),available_qty,VALUES(available_qty)),"
                + "merchant_state=IF(merchant_id=VALUES(merchant_id),merchant_state,VALUES(merchant_state)),"
                + "stock_id=VALUES(stock_id),target_id=VALUES(target_id),merchant_id=VALUES(merchant_id),category=VALUES(category),spu_id=VALUES(spu_id),"
                + "sku_code=VALUES(sku_code),sale_mode=VALUES(sale_mode),price_cents=VALUES(price_cents),"
                + "listing_state=VALUES(listing_state),expires_at_ms=VALUES(expires_at_ms),"
                + "title=VALUES(title)";
        try (var statement = connection.prepareStatement(upsert)) {
            statement.setString(1, row.listingId());
            statement.setString(2, row.scene());
            statement.setString(3, row.merchantId());
            statement.setString(4, row.category());
            statement.setString(5, row.spuId());
            statement.setString(6, row.skuCode());
            statement.setString(7, row.saleMode());
            statement.setLong(8, row.priceCents());
            statement.setInt(9, row.availableQty());
            statement.setString(10, row.listingState());
            statement.setString(11, row.merchantState());
            if (row.expiresAtMs() == null)
                statement.setNull(12, Types.BIGINT);
            else
                statement.setLong(12, row.expiresAtMs());
            statement.setString(13, row.title());
            statement.setString(14, row.stockId());
            statement.setString(15, row.targetId());
            statement.executeUpdate();
        }
    }
}
