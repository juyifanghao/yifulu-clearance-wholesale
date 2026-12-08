package com.yifulu.market.app.mybatis.engine;

import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.engine.PiiEncryptedColumn;
import com.yifulu.market.infrastructure.mybatis.engine.RelationalAggregateTable;
import com.yifulu.market.infrastructure.mybatis.engine.RelationalEngineMappers;
import com.yifulu.market.infrastructure.mybatis.engine.RelationalEnginePiiMapper;
import com.yifulu.market.infrastructure.mybatis.engine.RelationalEngineQueryMapper;
import com.yifulu.market.infrastructure.mybatis.engine.RelationalEngineWriteMapper;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 关系型主引擎新增 Mapper（Query/Write/PII）的真实 MySQL {@link MyBatisExplainGate} 样例参数与执行入口。
 */
public final class RelationalEngineExplainFixtures {
    private static final String QUERY_PREFIX = RelationalEngineQueryMapper.class.getName() + ".";
    private static final String WRITE_PREFIX = RelationalEngineWriteMapper.class.getName() + ".";
    private static final String PII_PREFIX = RelationalEnginePiiMapper.class.getName() + ".";

    private RelationalEngineExplainFixtures() {
    }

    /** 对引擎全部新增 SELECT/UPDATE/DELETE 语句运行真实 MySQL EXPLAIN 补偿门禁。 */
    public static MyBatisExplainGate.ExplainReport verifyAllEngineStatements(
            DataSource dataSource,
            String merchantId,
            String orderId,
            String listingId,
            String userId,
            LocalDateTime windowStart,
            LocalDateTime windowEnd) throws SQLException {
        seedExplainCardinality(dataSource, merchantId, userId, windowStart);
        SqlSessionFactory engineFactory = RelationalEngineMappers.buildEngineOnlySessionFactory(dataSource);
        Map<String, Object> params = buildSampleParameters(
                merchantId, orderId, listingId, userId, windowStart, windowEnd);
        return MyBatisExplainGate.verifyAll(engineFactory, dataSource, params);
    }

    /** 补充多商家、多状态、跨窗口历史样本行并刷新统计信息，确保 MySQL 8.0 CBO 依据真实选择性走索引。 */
    private static void seedExplainCardinality(
            DataSource dataSource,
            String anchorMerchantId,
            String anchorUserId,
            LocalDateTime windowStart) throws SQLException {
        LocalDateTime oldTime = windowStart.minusDays(30);
        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            try (PreparedStatement insertUser = conn.prepareStatement(
                    "INSERT INTO user_account (id, version, login_enc, login_bidx, password_hash, enabled)"
                            + " VALUES (?, 0, ?, ?, '', 1)");
                    PreparedStatement insertMerchant = conn.prepareStatement(
                            "INSERT INTO merchant (id, version, owner_id, legal_name_enc, qualification_ref_enc, state, reason, seller_type)"
                                    + " VALUES (?, 0, ?, 'v1:k2:seed', 'v1:k2:seed', 'ACTIVE', '', 'MERCHANT')");
                    PreparedStatement insertInv = conn.prepareStatement(
                            "INSERT INTO inventory_item (id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota)"
                                    + " VALUES (?, 0, ?, 100, 0, 0, 1, 0)");
                    PreparedStatement insertListing = conn.prepareStatement(
                            "INSERT INTO listing (id, version, merchant_id, scene, target_id, stock_id, spu_id, category_code, title, min_price_cents, content_version, state, review_reason)"
                                    + " VALUES (?, 0, ?, 'WHOLESALE', ?, ?, 'SPU-SEED', 'GENERAL', 'Seed', 1000, 0, ?, '')");
                    PreparedStatement insertOrder = conn.prepareStatement(
                            "INSERT INTO trade_order (id, version, owner_id, merchant_id, scene, goods_cents, freight_cents, total_cents, delivery_method, receiver_enc, phone_enc, phone_bidx, address_enc, payee_ref_enc, state, payment_state, created_at, expires_at)"
                                    + " VALUES (?, 0, ?, ?, 'WHOLESALE', 1000, 0, 1000, 'SHIP', 'v1:k2:s', 'v1:k2:s', ?, 'v1:k2:s', 'v1:k2:s', ?, 'UNPAID', ?, ?)");
                    PreparedStatement insertOrderLine = conn.prepareStatement(
                            "INSERT INTO trade_order_line (order_id, line_id, listing_id, stock_id, content_version, title, quantity, goods_cents, disclosure_snapshot)"
                                    + " VALUES (?, 'line-1', ?, ?, 0, 'Seed', 1, 1000, '{}')");
                    PreparedStatement insertPay = conn.prepareStatement(
                            "INSERT INTO payment_order (id, version, owner_id, merchant_id, order_id, channel, payee_ref_enc, payee_ref_bidx, amount_cents, refunded_cents, state, paid_at)"
                                    + " VALUES (?, 0, ?, ?, ?, 'TEST', 'v1:k2:s', ?, 1000, 0, ?, ?)")) {
                String[] orderStates = {"PENDING_PAYMENT", "ACTIVE", "COMPLETED", "CANCELLED", "CLOSED"};
                String[] listingStates = {"PENDING_REVIEW", "PUBLISHED", "REJECTED", "SUSPENDED"};
                for (int index = 0; index < 80; index++) {
                    String otherUser = "usr_exp_" + index;
                    String otherMerchant = "mch_exp_" + index;
                    String hex64 = String.format("%064x", index + 1000);
                    insertUser.setString(1, otherUser);
                    insertUser.setString(2, "v1:k2:u" + index);
                    insertUser.setString(3, hex64);
                    insertUser.addBatch();

                    insertMerchant.setString(1, otherMerchant);
                    insertMerchant.setString(2, otherUser);
                    insertMerchant.addBatch();

                    String stockId = "stk_exp_" + index;
                    insertInv.setString(1, stockId);
                    insertInv.setString(2, otherMerchant);
                    insertInv.addBatch();

                    String listingId = "lst_exp_" + index;
                    insertListing.setString(1, listingId);
                    insertListing.setString(2, otherMerchant);
                    insertListing.setString(3, "tgt_exp_" + index);
                    insertListing.setString(4, stockId);
                    insertListing.setString(5, listingStates[index % listingStates.length]);
                    insertListing.addBatch();

                    String orderId = "ord_exp_" + index;
                    insertOrder.setString(1, orderId);
                    insertOrder.setString(2, index % 4 == 0 ? anchorUserId : otherUser);
                    insertOrder.setString(3, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertOrder.setString(4, hex64);
                    insertOrder.setString(5, orderStates[index % orderStates.length]);
                    insertOrder.setTimestamp(6, Timestamp.valueOf(oldTime.minusHours(index)));
                    insertOrder.setTimestamp(7, Timestamp.valueOf(oldTime.plusHours(1)));
                    insertOrder.addBatch();

                    insertOrderLine.setString(1, orderId);
                    insertOrderLine.setString(2, listingId);
                    insertOrderLine.setString(3, stockId);
                    insertOrderLine.addBatch();

                    insertPay.setString(1, "pay_exp_" + index);
                    insertPay.setString(2, otherUser);
                    insertPay.setString(3, otherMerchant);
                    insertPay.setString(4, orderId);
                    insertPay.setString(5, hex64);
                    insertPay.setString(6, index % 3 == 0 ? "CLOSED" : "SUCCEEDED");
                    insertPay.setTimestamp(7, Timestamp.valueOf(oldTime.minusHours(index)));
                    insertPay.addBatch();
                }
                insertUser.executeBatch();
                insertMerchant.executeBatch();
                insertInv.executeBatch();
                insertListing.executeBatch();
                insertOrder.executeBatch();
                insertOrderLine.executeBatch();
                insertPay.executeBatch();
                conn.commit();
            }
            try (Statement stmt = conn.createStatement()) {
                for (String tbl : List.of(
                        "user_account", "merchant", "inventory_item", "listing",
                        "trade_order", "trade_order_line", "payment_order", "refund_order")) {
                    stmt.execute("ANALYZE TABLE `" + tbl + "`");
                }
            }
        }
    }

    private static Map<String, Object> buildSampleParameters(
            String merchantId,
            String orderId,
            String listingId,
            String userId,
            LocalDateTime windowStart,
            LocalDateTime windowEnd) {
        var params = new LinkedHashMap<String, Object>();

        params.put(QUERY_PREFIX + "selectAggregateIdsByFilter", Map.of(
                "table", RelationalAggregateTable.TRADE_ORDER,
                "ownerId", userId,
                "merchantId", merchantId,
                "state", "ACTIVE",
                "afterId", "",
                "limit", 20));
        params.put(QUERY_PREFIX + "selectAggregateNewestKeysByFilter", Map.of(
                "table", RelationalAggregateTable.TRADE_ORDER,
                "merchantId", merchantId,
                "state", "ACTIVE",
                "hasCursor", true,
                "cursorTime", windowEnd,
                "cursorId", orderId,
                "limit", 20));
        params.put(QUERY_PREFIX + "selectAggregateSortTimeById", Map.of(
                "table", RelationalAggregateTable.TRADE_ORDER,
                "id", orderId,
                "merchantId", merchantId));
        params.put(QUERY_PREFIX + "countByMerchantFiltered", Map.of(
                "table", RelationalAggregateTable.PICKUP_POINT,
                "merchantIds", List.of(merchantId),
                "state", "ACTIVE"));
        params.put(QUERY_PREFIX + "countByStateFiltered", Map.of(
                "table", RelationalAggregateTable.TRADE_ORDER,
                "merchantId", merchantId));
        params.put(QUERY_PREFIX + "searchCatalogIds", Map.of(
                "activeAt", windowStart,
                "scene", "WHOLESALE",
                "category", "GENERAL",
                "merchantId", merchantId,
                "afterId", "",
                "limit", 20));

        Map<String, Object> windowOnly = Map.of("windowStart", windowStart, "windowEnd", windowEnd);
        Map<String, Object> merchantWindow = Map.of(
                "merchantId", merchantId, "windowStart", windowStart, "windowEnd", windowEnd);
        Map<String, Object> merchantOnly = Map.of("merchantId", merchantId);

        params.put(QUERY_PREFIX + "countOrdersCreatedPlatform", windowOnly);
        params.put(QUERY_PREFIX + "countOrdersCreatedByMerchant", merchantWindow);
        params.put(QUERY_PREFIX + "countOrdersByStatePlatform", Map.of());
        params.put(QUERY_PREFIX + "countOrdersByStateByMerchant", merchantOnly);
        params.put(QUERY_PREFIX + "countPendingShipmentsPlatform", Map.of());
        params.put(QUERY_PREFIX + "countPendingShipmentsByMerchant", merchantOnly);
        params.put(QUERY_PREFIX + "sumConfirmedPaymentsPlatform", windowOnly);
        params.put(QUERY_PREFIX + "sumConfirmedPaymentsByMerchant", merchantWindow);
        params.put(QUERY_PREFIX + "selectAcceptedPaymentsByDayPlatform", windowOnly);
        params.put(QUERY_PREFIX + "selectAcceptedPaymentsByDayByMerchant", merchantWindow);
        params.put(QUERY_PREFIX + "sumSucceededRefundsPlatform", windowOnly);
        params.put(QUERY_PREFIX + "sumSucceededRefundsByMerchant", merchantWindow);
        params.put(QUERY_PREFIX + "selectCatalogDashboardPlatform", Map.of("activeAt", windowStart));
        params.put(QUERY_PREFIX + "selectCatalogDashboardByMerchant", Map.of(
                "merchantId", merchantId, "activeAt", windowStart));
        params.put(QUERY_PREFIX + "countMerchantLowStockItems", merchantOnly);
        params.put(QUERY_PREFIX + "selectSucceededPaymentIdsInWindow", Map.of(
                "merchantId", merchantId, "periodStart", windowStart, "periodEnd", windowEnd));
        params.put(QUERY_PREFIX + "selectSucceededRefundIdsInWindow", Map.of(
                "merchantId", merchantId, "periodStart", windowStart, "periodEnd", windowEnd));
        params.put(QUERY_PREFIX + "selectSucceededRefundIdsByOrders", Map.of(
                "merchantId", merchantId, "periodEnd", windowEnd, "orderIds", List.of(orderId)));

        params.put(WRITE_PREFIX + "lockRowById", Map.of(
                "table", RelationalAggregateTable.USER_ACCOUNT, "id", userId));
        params.put(WRITE_PREFIX + "updatePermissionRevisionOptimistic", Map.of(
                "id", "PLATFORM", "newVersion", 1L, "revision", 2L,
                "updatedAt", windowEnd, "expectedVersion", 0L));
        params.put(WRITE_PREFIX + "updateSchedulerLeaseOptimistic", Map.of(
                "id", "lease_explain_probe", "newVersion", 1L, "holderId", "holder-1",
                "leasedUntil", windowEnd, "updatedAt", windowStart, "expectedVersion", 0L));
        params.put(WRITE_PREFIX + "syncListingCatalogIndexByTarget", Map.of(
                "scene", "WHOLESALE", "targetId", listingId, "spuId", "SPU-EXPLAIN",
                "categoryCode", "GENERAL", "title", "Explain Probe", "minPriceCents", 1000L));

        params.put(PII_PREFIX + "countPiiColumnStatus", Map.of(
                "column", PiiEncryptedColumn.USER_LOGIN, "activePrefixPattern", "v1:k2:%"));
        params.put(PII_PREFIX + "selectStalePiiColumnBatch", Map.of(
                "column", PiiEncryptedColumn.USER_LOGIN,
                "activePrefixPattern", "v1:k2:%",
                "afterPk", "",
                "limit", 50));
        params.put(PII_PREFIX + "updatePiiColumnValue", Map.of(
                "column", PiiEncryptedColumn.USER_LOGIN,
                "primaryKey", userId,
                "newValue", "v1:k2:probe",
                "previousValue", "v1:k1:probe"));
        params.put(PII_PREFIX + "selectStaleReconciliationMismatchBatch", Map.of(
                "activePrefixPattern", "v1:k2:%", "afterId", 0L, "limit", 50));
        params.put(PII_PREFIX + "updateReconciliationMismatchCiphertext", Map.of(
                "rowId", 1L, "newValue", "v1:k2:probe", "previousValue", "v1:k1:probe"));

        return params;
    }
}
