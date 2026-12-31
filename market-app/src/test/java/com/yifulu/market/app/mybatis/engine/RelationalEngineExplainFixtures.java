package com.yifulu.market.app.mybatis.engine;

import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryMapper;
import com.yifulu.market.infrastructure.mybatis.operations.query.DashboardQueryMapper;
import com.yifulu.market.infrastructure.mybatis.operations.query.ReconciliationQueryMapper;
import com.yifulu.market.infrastructure.mybatis.pii.PiiEncryptedColumn;
import com.yifulu.market.infrastructure.mybatis.pii.PiiRotationMapper;
import com.yifulu.market.infrastructure.mybatis.tx.AggregateCursorQueryMapper;
import com.yifulu.market.infrastructure.mybatis.tx.MyBatisMapperRegistry;
import com.yifulu.market.infrastructure.mybatis.tx.RelationalAggregateTable;
import com.yifulu.market.infrastructure.mybatis.tx.RelationalBatchMapper;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSessionFactory;

/**
 * 通用游标/行锁、CQRS 读侧查询（Catalog/Dashboard/Reconciliation）、批量水合与 PII 轮换 Mapper 的
 * 真实 MySQL {@link MyBatisExplainGate} 样例参数与执行入口。
 */
public final class RelationalEngineExplainFixtures {
    private static final String CURSOR_PREFIX = AggregateCursorQueryMapper.class.getName() + ".";
    private static final String CATALOG_QUERY_PREFIX = CatalogQueryMapper.class.getName() + ".";
    private static final String DASHBOARD_QUERY_PREFIX = DashboardQueryMapper.class.getName() + ".";
    private static final String RECON_QUERY_PREFIX = ReconciliationQueryMapper.class.getName() + ".";
    private static final String BATCH_PREFIX = RelationalBatchMapper.class.getName() + ".";
    private static final String PII_PREFIX = PiiRotationMapper.class.getName() + ".";

    private RelationalEngineExplainFixtures() {
    }

    /** 对全部跨聚合查询、CQRS 读侧查询、批量水合与 PII 轮换 SELECT/UPDATE/DELETE 语句运行真实 MySQL EXPLAIN 补偿门禁。 */
    public static MyBatisExplainGate.ExplainReport verifyAllEngineStatements(
            DataSource dataSource,
            String merchantId,
            String orderId,
            String listingId,
            String userId,
            LocalDateTime windowStart,
            LocalDateTime windowEnd) throws SQLException {
        seedExplainCardinality(dataSource, merchantId, userId, windowStart);
        SqlSessionFactory coreFactory = MyBatisMapperRegistry.buildCoreOnlySessionFactory(dataSource);
        Map<String, Object> params = buildSampleParameters(
                merchantId, orderId, listingId, userId, windowStart, windowEnd);
        return MyBatisExplainGate.verifyAll(coreFactory, dataSource, params);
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
                    "INSERT INTO user_account (id, version, login, password_hash, enabled)"
                            + " VALUES (?, 0, ?, '', 1)");
                    PreparedStatement insertMerchant = conn.prepareStatement(
                            "INSERT INTO merchant (id, version, owner_id, legal_name, qualification_ref, categories_json, state, reason, seller_type)"
                                    + " VALUES (?, 0, ?, 'Seed Merchant', 'QUAL-SEED', '[\"GENERAL\"]', ?, '', 'MERCHANT')");
                    PreparedStatement insertStorefront = conn.prepareStatement(
                            "INSERT INTO storefront (merchant_id, version, owner_id, shop_name, logo_ref, intro, service_phone, pickup_address, updated_at)"
                                    + " VALUES (?, 0, ?, ?, '', 'Seed intro', '400-000-0000', 'Seed Addr', ?)");
                    PreparedStatement insertInv = conn.prepareStatement(
                            "INSERT INTO inventory_item (id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota)"
                                    + " VALUES (?, 0, ?, 100, 0, 0, 1, 0)");
                    PreparedStatement insertOffer = conn.prepareStatement(
                            "INSERT INTO wholesale_offer (id, version, merchant_id, stock_id, spu_id, sku_code, sku_code_norm, title, category_code, unit, min_order_qty, purchase_step, min_price_cents, tiers_json, images_json, specs_json, delivery_fee_cents, description, state, published_at)"
                                    + " VALUES (?, 0, ?, ?, 'SPU-SEED', ?, ?, 'Seed', 'GENERAL', '件', 1, 1, 1000, '[{\"threshold\":1,\"unitPriceCents\":1000}]', '[]', '{}', 0, 'Seed desc', ?, ?)");
                    PreparedStatement insertOrder = conn.prepareStatement(
                            "INSERT INTO trade_order (id, version, owner_id, merchant_id, scene, goods_cents, freight_cents, total_cents, delivery_method, receiver, phone_enc, phone_bidx, address, payee_ref, state, payment_state, created_at, expires_at)"
                                    + " VALUES (?, 0, ?, ?, 'WHOLESALE', 1000, 0, 1000, 'SHIP', 'Seed', 'v1:k2:s', ?, 'Seed Addr', 'PAYEE-SEED', ?, 'UNPAID', ?, ?)");
                    PreparedStatement insertOrderLine = conn.prepareStatement(
                            "INSERT INTO trade_order_line (order_id, line_id, listing_id, stock_id, content_version, title, quantity, goods_cents, disclosure_snapshot, fulfillment_mode)"
                                    + " VALUES (?, 'line-1', ?, ?, 0, 'Seed', 1, 1000, '{}', ?)");
                    PreparedStatement insertPay = conn.prepareStatement(
                            "INSERT INTO payment_order (id, version, owner_id, merchant_id, order_id, channel, payee_ref, amount_cents, refunded_cents, state, paid_at)"
                                    + " VALUES (?, 0, ?, ?, ?, 'TEST', 'PAYEE-SEED', 1000, 0, ?, ?)");
                    PreparedStatement insertRefund = conn.prepareStatement(
                            "INSERT INTO refund_order (id, version, owner_id, merchant_id, order_id, payment_id, amount_cents, state, confirmed_at, requested_by, provider_refunded_at, settlement_channel, provider_status)"
                                    + " VALUES (?, 0, ?, ?, ?, ?, 500, ?, ?, ?, ?, 'TEST', 'SUCCESS')");
                    PreparedStatement insertSupplier = conn.prepareStatement(
                            "INSERT INTO supplier (id, version, merchant_id, name, state)"
                                    + " VALUES (?, 0, ?, 'Seed Sup', 'ACTIVE')");
                    PreparedStatement insertDispatch = conn.prepareStatement(
                            "INSERT INTO fulfillment_dispatch (id, version, merchant_id, order_id, supplier_id, scene, receiver, phone_enc, address, state, created_at)"
                                    + " VALUES (?, 0, ?, ?, ?, 'WHOLESALE', 'Seed', 'v1:k2:s', 'Seed Addr', ?, ?)");
                    PreparedStatement insertShipment = conn.prepareStatement(
                            "INSERT INTO shipment (id, version, owner_id, merchant_id, order_id, method, state, fulfillment_mode, supplier_id, dispatch_id, created_at)"
                                    + " VALUES (?, 0, ?, ?, ?, 'SHIP', ?, 'SUPPLIER_DROPSHIP', ?, ?, ?)");
                    PreparedStatement insertLot = conn.prepareStatement(
                            "INSERT INTO clearance_lot (id, version, merchant_id, stock_id, title, category_code, sale_mode, unit_or_lot_price_cents, negotiable, disclosure_condition, disclosure_defects, disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms, disclosure_policy_version, disclosure_ownership_declaration, images_json, supports_ship, supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode, state, published_at)"
                                    + " VALUES (?, 0, ?, ?, 'Seed Lot', 'GENERAL', 'PIECE', 1000, 1, 'NEW', 'none', 'loc', 'hand', 'after', 'v1', 'own', '[]', 1, 0, 0, ?, 'COMPANY_WAREHOUSE', ?, ?)");
                    PreparedStatement insertQuote = conn.prepareStatement(
                            "INSERT INTO quotation (id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode, quantity, goods_total_cents, message, state, expires_at)"
                                    + " VALUES (?, 0, ?, ?, ?, 0, 'PIECE', 1, 1000, 'Seed msg', ?, ?)");
                    PreparedStatement insertAppointment = conn.prepareStatement(
                            "INSERT INTO appointment (id, version, owner_id, merchant_id, lot_id, requested_at, message, state, reply)"
                                    + " VALUES (?, 0, ?, ?, ?, ?, 'Seed apt', ?, '')");
                    PreparedStatement insertVoucher = conn.prepareStatement(
                            "INSERT INTO payment_voucher (id, version, owner_id, merchant_id, payment_id, evidence_ids_json, payer_note, state, submitted_at)"
                                    + " VALUES (?, 0, ?, ?, ?, '[\"ev_seed\"]', 'Seed voucher', ?, ?)");
                    PreparedStatement insertInvoice = conn.prepareStatement(
                            "INSERT INTO invoice_request (id, version, owner_id, merchant_id, order_id, amount_cents, invoice_type, buyer_kind, title, tax_id, email, state, created_at, updated_at)"
                                    + " VALUES (?, 0, ?, ?, ?, 1000, 'NORMAL', 'ENTERPRISE', 'Seed Title', ?, 'seed@example.com', ?, ?, ?)");
                    PreparedStatement insertAfterSales = conn.prepareStatement(
                            "INSERT INTO after_sales_case (id, version, owner_id, merchant_id, order_id, type, freight_cents, total_refund_cents, reason, evidence_ids_json, timeline_json, state, decision_reason, created_at)"
                                    + " VALUES (?, 0, ?, ?, ?, 'REFUND_ONLY', 0, 500, 'Seed reason', '[\"ev_seed\"]', '[]', ?, '', ?)")) {
                String[] merchantStates = {"ACTIVE", "APPLIED", "SUSPENDED", "REJECTED"};
                String[] orderStates = {"PENDING_PAYMENT", "ACTIVE", "COMPLETED", "CANCELLED", "CLOSED"};
                String[] listingStates = {"PENDING_REVIEW", "PUBLISHED", "REJECTED", "SUSPENDED"};
                String[] afterSalesStates = {"APPLIED", "APPROVED", "DISPUTED", "REFUNDED", "CLOSED", "REJECTED"};
                String[] invoiceStates = {
                        "REQUESTED", "ISSUED", "REJECTED", "RED_FLUSH_REQUIRED",
                        "RED_FLUSH_PENDING_VERIFICATION", "RED_FLUSHED"
                };
                for (int index = 0; index < 80; index++) {
                    String otherUser = "usr_exp_" + index;
                    String otherMerchant = "mch_exp_" + index;
                    String hex64 = String.format("%064x", index + 1000);
                    insertUser.setString(1, otherUser);
                    insertUser.setString(2, "exp_user_" + index);
                    insertUser.addBatch();

                    insertMerchant.setString(1, otherMerchant);
                    insertMerchant.setString(2, otherUser);
                    insertMerchant.setString(3, merchantStates[index % merchantStates.length]);
                    insertMerchant.addBatch();

                    insertStorefront.setString(1, otherMerchant);
                    insertStorefront.setString(2, otherUser);
                    insertStorefront.setString(3, index % 10 == 0 ? "星河源头严选旗舰店" : "Seed Store " + index);
                    insertStorefront.setObject(4, oldTime.minusHours(index));
                    insertStorefront.addBatch();

                    String stockId = "stk_exp_" + index;
                    insertInv.setString(1, stockId);
                    insertInv.setString(2, otherMerchant);
                    insertInv.addBatch();

                    String offerId = "off_exp_" + index;
                    String skuCode = "SKU-EXP-" + index;
                    String offerState = listingStates[index % listingStates.length];
                    insertOffer.setString(1, offerId);
                    insertOffer.setString(2, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertOffer.setString(3, stockId);
                    insertOffer.setString(4, skuCode);
                    insertOffer.setString(5, skuCode);
                    insertOffer.setString(6, offerState);
                    insertOffer.setObject(7, oldTime.minusHours(index));
                    insertOffer.addBatch();

                    String orderId = "ord_exp_" + index;
                    insertOrder.setString(1, orderId);
                    insertOrder.setString(2, index % 4 == 0 ? anchorUserId : otherUser);
                    insertOrder.setString(3, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertOrder.setString(4, hex64);
                    insertOrder.setString(5, orderStates[index % orderStates.length]);
                    insertOrder.setObject(6, oldTime.minusHours(index));
                    insertOrder.setObject(7, oldTime.plusHours(1));
                    insertOrder.addBatch();

                    insertOrderLine.setString(1, orderId);
                    insertOrderLine.setString(2, offerId);
                    insertOrderLine.setString(3, stockId);
                    insertOrderLine.setString(4, index % 2 == 0 ? "COMPANY_WAREHOUSE" : "SUPPLIER_DROPSHIP");
                    insertOrderLine.addBatch();

                    insertPay.setString(1, "pay_exp_" + index);
                    insertPay.setString(2, otherUser);
                    insertPay.setString(3, otherMerchant);
                    insertPay.setString(4, orderId);
                    insertPay.setString(5, index % 3 == 0 ? "CLOSED" : "SUCCEEDED");
                    insertPay.setObject(6, oldTime.minusHours(index));
                    insertPay.addBatch();

                    insertRefund.setString(1, "ref_exp_" + index);
                    insertRefund.setString(2, index % 4 == 0 ? anchorUserId : otherUser);
                    insertRefund.setString(3, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertRefund.setString(4, orderId);
                    insertRefund.setString(5, "pay_exp_" + index);
                    insertRefund.setString(6, index % 3 == 0 ? "REQUESTED" : "SUCCEEDED");
                    insertRefund.setObject(7, oldTime.minusHours(index));
                    insertRefund.setString(8, otherUser);
                    insertRefund.setObject(9, index % 2 == 0 ? oldTime.minusHours(index) : null);
                    insertRefund.addBatch();

                    String supplierId = "sup_exp_" + index;
                    insertSupplier.setString(1, supplierId);
                    insertSupplier.setString(2, otherMerchant);
                    insertSupplier.addBatch();

                    String dispatchId = "dsp_exp_" + index;
                    insertDispatch.setString(1, dispatchId);
                    insertDispatch.setString(2, otherMerchant);
                    insertDispatch.setString(3, orderId);
                    insertDispatch.setString(4, supplierId);
                    insertDispatch.setString(5, index % 2 == 0 ? "PENDING" : "SHIPPED");
                    insertDispatch.setObject(6, oldTime.minusHours(index));
                    insertDispatch.addBatch();

                    insertShipment.setString(1, "shp_exp_" + index);
                    insertShipment.setString(2, otherUser);
                    insertShipment.setString(3, otherMerchant);
                    insertShipment.setString(4, orderId);
                    insertShipment.setString(5, index % 2 == 0 ? "SHIPPED" : "RECEIVED");
                    insertShipment.setString(6, supplierId);
                    insertShipment.setString(7, dispatchId);
                    insertShipment.setObject(8, oldTime.minusHours(index));
                    insertShipment.addBatch();

                    String lotId = "lot_exp_" + index;
                    insertLot.setString(1, lotId);
                    insertLot.setString(2, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertLot.setString(3, stockId);
                    insertLot.setObject(4, windowStart.plusDays(30));
                    insertLot.setString(5, listingStates[index % listingStates.length]);
                    insertLot.setObject(6, oldTime.minusHours(index));
                    insertLot.addBatch();

                    insertQuote.setString(1, "quo_exp_" + index);
                    insertQuote.setString(2, index % 4 == 0 ? anchorUserId : otherUser);
                    insertQuote.setString(3, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertQuote.setString(4, lotId);
                    insertQuote.setString(5, index % 2 == 0 ? "REQUESTED" : "ISSUED");
                    insertQuote.setObject(6, windowStart.plusDays(7));
                    insertQuote.addBatch();

                    insertAppointment.setString(1, "apt_exp_" + index);
                    insertAppointment.setString(2, index % 4 == 0 ? anchorUserId : otherUser);
                    insertAppointment.setString(3, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertAppointment.setString(4, lotId);
                    insertAppointment.setObject(5, index % 3 == 0 ? oldTime : windowStart.plusDays(5));
                    insertAppointment.setString(6, index % 2 == 0 ? "REQUESTED" : "ACCEPTED");
                    insertAppointment.addBatch();

                    insertVoucher.setString(1, "vch_exp_" + index);
                    insertVoucher.setString(2, index % 4 == 0 ? anchorUserId : otherUser);
                    insertVoucher.setString(3, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertVoucher.setString(4, "pay_exp_" + index);
                    insertVoucher.setString(5, index % 2 == 0 ? "SUBMITTED" : "VERIFIED");
                    insertVoucher.setObject(6, oldTime.minusHours(index));
                    insertVoucher.addBatch();

                    insertInvoice.setString(1, "inv_exp_" + index);
                    insertInvoice.setString(2, index % 4 == 0 ? anchorUserId : otherUser);
                    insertInvoice.setString(3, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertInvoice.setString(4, orderId);
                    insertInvoice.setString(5, String.format("91330100MA27EXP%03d", index));
                    insertInvoice.setString(6, invoiceStates[index % invoiceStates.length]);
                    insertInvoice.setObject(7, oldTime.minusHours(index));
                    insertInvoice.setObject(8, oldTime.minusHours(index));
                    insertInvoice.addBatch();

                    insertAfterSales.setString(1, "as_exp_" + index);
                    insertAfterSales.setString(2, index % 4 == 0 ? anchorUserId : otherUser);
                    insertAfterSales.setString(3, index % 10 == 0 ? anchorMerchantId : otherMerchant);
                    insertAfterSales.setString(4, orderId);
                    insertAfterSales.setString(5, afterSalesStates[index % afterSalesStates.length]);
                    insertAfterSales.setObject(6, oldTime.minusHours(index));
                    insertAfterSales.addBatch();
                }
                insertUser.executeBatch();
                insertMerchant.executeBatch();
                insertStorefront.executeBatch();
                insertInv.executeBatch();
                insertOffer.executeBatch();
                insertOrder.executeBatch();
                insertOrderLine.executeBatch();
                insertPay.executeBatch();
                insertRefund.executeBatch();
                insertVoucher.executeBatch();
                insertSupplier.executeBatch();
                insertDispatch.executeBatch();
                insertShipment.executeBatch();
                insertLot.executeBatch();
                insertQuote.executeBatch();
                insertAppointment.executeBatch();
                insertInvoice.executeBatch();
                insertAfterSales.executeBatch();
                conn.commit();
            }
            try (Statement stmt = conn.createStatement()) {
                for (String tbl : List.of(
                        "user_account", "merchant", "storefront", "inventory_item", "wholesale_offer",
                        "trade_order", "trade_order_line", "payment_order", "payment_voucher", "refund_order",
                        "supplier", "fulfillment_dispatch", "shipment", "clearance_lot", "quotation",
                        "appointment", "invoice_request", "after_sales_case")) {
                    stmt.execute("ANALYZE TABLE `" + tbl + "`");
                }
            }
        }
    }

    public static Map<String, Object> buildSampleParameters(
            String merchantId,
            String orderId,
            String listingId,
            String userId,
            LocalDateTime windowStart,
            LocalDateTime windowEnd) {
        var params = new LinkedHashMap<String, Object>();

        params.put(CURSOR_PREFIX + "selectAggregateIdsByFilter", Map.of(
                "table", RelationalAggregateTable.TRADE_ORDER,
                "ownerId", userId,
                "merchantId", merchantId,
                "state", "ACTIVE",
                "afterId", "",
                "limit", 20));
        params.put(CURSOR_PREFIX + "selectAggregateNewestKeysByFilter", Map.of(
                "table", RelationalAggregateTable.TRADE_ORDER,
                "merchantId", merchantId,
                "state", "ACTIVE",
                "hasCursor", true,
                "cursorTime", windowEnd,
                "cursorId", orderId,
                "limit", 20));
        params.put(CURSOR_PREFIX + "selectAggregateSortTimeById", Map.of(
                "table", RelationalAggregateTable.TRADE_ORDER,
                "id", orderId,
                "merchantId", merchantId));
        params.put(CURSOR_PREFIX + "selectAggregateNewestKeysByOrderId", Map.of(
                "table", RelationalAggregateTable.PAYMENT_ORDER,
                "orderId", orderId,
                "merchantId", merchantId,
                "hasCursor", false,
                "limit", 20));
        params.put(CURSOR_PREFIX + "selectAggregateSortTimeByIdAndOrderId", Map.of(
                "table", RelationalAggregateTable.PAYMENT_ORDER,
                "id", "pay_exp_0",
                "orderId", "ord_exp_0",
                "merchantId", "mch_exp_0"));
        params.put(CURSOR_PREFIX + "selectSupplierShipmentNewestKeys", Map.of(
                "supplierIds", List.of("sup_exp_0"),
                "state", "SHIPPED",
                "hasCursor", false,
                "limit", 20));
        params.put(CURSOR_PREFIX + "selectSupplierShipmentSortTimeById", Map.of(
                "id", "shp_exp_0",
                "supplierIds", List.of("sup_exp_0"),
                "state", "SHIPPED"));
        params.put(CURSOR_PREFIX + "selectSupplierDispatchNewestKeys", Map.of(
                "supplierIds", List.of("sup_exp_0"),
                "state", "PENDING",
                "hasCursor", false,
                "limit", 20));
        params.put(CURSOR_PREFIX + "selectSupplierDispatchSortTimeById", Map.of(
                "id", "dsp_exp_0",
                "supplierIds", List.of("sup_exp_0"),
                "state", "PENDING"));
        params.put(CURSOR_PREFIX + "lockRowById", Map.of(
                "table", RelationalAggregateTable.USER_ACCOUNT, "id", userId));

        params.put(CATALOG_QUERY_PREFIX + "searchClearanceCatalogIds", Map.of(
                "activeAt", windowStart,
                "category", "GENERAL",
                "merchantId", merchantId,
                "saleMode", "PIECE",
                "inStockOnly", true,
                "afterId", "",
                "limit", 20));
        params.put(CATALOG_QUERY_PREFIX + "searchWholesaleCatalogIds", Map.of(
                "category", "GENERAL",
                "merchantId", merchantId,
                "spuId", "SPU-SEED",
                "inStockOnly", true,
                "afterId", "",
                "limit", 20));
        params.put(CATALOG_QUERY_PREFIX + "searchClearanceCatalogByPrice", Map.of(
                "activeAt", windowStart,
                "category", "GENERAL",
                "saleMode", "PIECE",
                "inStockOnly", true,
                "ascending", true,
                "hasCursor", true,
                "cursorPrice", 500L,
                "cursorId", "",
                "limit", 20));
        params.put(CATALOG_QUERY_PREFIX + "searchWholesaleCatalogByPrice", Map.of(
                "category", "GENERAL",
                "inStockOnly", true,
                "ascending", true,
                "hasCursor", true,
                "cursorPrice", 500L,
                "cursorId", "",
                "limit", 20));
        params.put(CATALOG_QUERY_PREFIX + "findActiveMerchantIdsByShopNameFulltext", Map.of(
                "ftQuery", "\"星河\""));
        params.put(CATALOG_QUERY_PREFIX + "findActiveMerchantIdsByLegalNameFulltext", Map.of(
                "ftQuery", "\"Seed\""));
        params.put(CATALOG_QUERY_PREFIX + "findActiveMerchantIdsByNameLikeFallback", Map.of(
                "pat", "%S%"));
        params.put(CATALOG_QUERY_PREFIX + "selectActiveMerchantNamesById", Map.of(
                "merchantId", merchantId));

        Map<String, Object> windowOnly = Map.of("windowStart", windowStart, "windowEnd", windowEnd);
        Map<String, Object> merchantWindow = Map.of(
                "merchantId", merchantId, "windowStart", windowStart, "windowEnd", windowEnd);
        Map<String, Object> merchantOnly = Map.of("merchantId", merchantId);

        params.put(DASHBOARD_QUERY_PREFIX + "countByMerchantFiltered", Map.of(
                "table", RelationalAggregateTable.PICKUP_POINT,
                "merchantIds", List.of(merchantId),
                "state", "ACTIVE"));
        params.put(DASHBOARD_QUERY_PREFIX + "countByStateFiltered", Map.of(
                "table", RelationalAggregateTable.TRADE_ORDER,
                "merchantId", merchantId));
        params.put(DASHBOARD_QUERY_PREFIX + "countByStatesFiltered", Map.of(
                "table", RelationalAggregateTable.PAYMENT_ORDER,
                "states", List.of("PENDING")));
        params.put(DASHBOARD_QUERY_PREFIX + "summarizePlatformInvoiceQueues", Map.of());
        params.put(DASHBOARD_QUERY_PREFIX + "selectUnresolvedReconciliationMismatchScopes", Map.of());
        params.put(DASHBOARD_QUERY_PREFIX + "countOrdersCreatedPlatform", windowOnly);
        params.put(DASHBOARD_QUERY_PREFIX + "countOrdersCreatedByMerchant", merchantWindow);
        params.put(DASHBOARD_QUERY_PREFIX + "countOrdersByStatePlatform", Map.of());
        params.put(DASHBOARD_QUERY_PREFIX + "countOrdersByStateByMerchant", merchantOnly);
        params.put(DASHBOARD_QUERY_PREFIX + "countPendingShipmentsPlatform", Map.of());
        params.put(DASHBOARD_QUERY_PREFIX + "countPendingShipmentsByMerchant", merchantOnly);
        params.put(DASHBOARD_QUERY_PREFIX + "sumConfirmedPaymentsPlatform", windowOnly);
        params.put(DASHBOARD_QUERY_PREFIX + "sumConfirmedPaymentsByMerchant", merchantWindow);
        params.put(DASHBOARD_QUERY_PREFIX + "selectAcceptedPaymentsByDayPlatform", windowOnly);
        params.put(DASHBOARD_QUERY_PREFIX + "selectAcceptedPaymentsByDayByMerchant", merchantWindow);
        params.put(DASHBOARD_QUERY_PREFIX + "sumSucceededRefundsPlatform", windowOnly);
        params.put(DASHBOARD_QUERY_PREFIX + "sumSucceededRefundsByMerchant", merchantWindow);
        params.put(DASHBOARD_QUERY_PREFIX + "selectCatalogDashboardPlatform", Map.of("activeAt", windowStart));
        params.put(DASHBOARD_QUERY_PREFIX + "selectPublishedCategoryCountsPlatform", Map.of("activeAt", windowStart));
        params.put(DASHBOARD_QUERY_PREFIX + "selectCatalogDashboardByMerchant", Map.of(
                "merchantId", merchantId, "activeAt", windowStart));
        params.put(DASHBOARD_QUERY_PREFIX + "countMerchantLowStockItems", Map.of(
                "merchantId", merchantId, "activeAt", windowStart));
        params.put(DASHBOARD_QUERY_PREFIX + "countActionablePendingQuotes", Map.of(
                "merchantId", merchantId, "activeAt", windowStart));
        params.put(DASHBOARD_QUERY_PREFIX + "countActionablePendingAppointments", Map.of(
                "merchantId", merchantId, "activeAt", windowStart));
        params.put(DASHBOARD_QUERY_PREFIX + "countOrdersByStateByBuyer", Map.of(
                "buyerId", userId, "windowStart", windowStart, "windowEnd", windowEnd));
        params.put(DASHBOARD_QUERY_PREFIX + "countBuyerPendingQuotes", Map.of(
                "buyerId", userId, "activeAt", windowStart));
        params.put(DASHBOARD_QUERY_PREFIX + "countBuyerPendingAppointments", Map.of(
                "buyerId", userId, "activeAt", windowStart));
        params.put(DASHBOARD_QUERY_PREFIX + "countBuyerPendingAfterSales", Map.of(
                "buyerId", userId));
        params.put(DASHBOARD_QUERY_PREFIX + "countBuyerActiveOrdersByDelivery", Map.of(
                "buyerId", userId));
        params.put(DASHBOARD_QUERY_PREFIX + "countBuyerValidInvoices", Map.of(
                "buyerId", userId));

        params.put(RECON_QUERY_PREFIX + "selectSucceededPaymentIdsInWindow", Map.of(
                "merchantId", merchantId, "periodStart", windowStart, "periodEnd", windowEnd));
        params.put(RECON_QUERY_PREFIX + "selectSucceededRefundIdsInWindow", Map.of(
                "merchantId", merchantId, "periodStart", windowStart, "periodEnd", windowEnd));
        params.put(RECON_QUERY_PREFIX + "selectSucceededRefundIdsByOrders", Map.of(
                "merchantId", merchantId, "periodEnd", windowEnd, "orderIds", List.of(orderId)));
        params.put(RECON_QUERY_PREFIX + "selectExceptionalOrderIds", Map.of(
                "orderIds", List.of(orderId, "ord_exp_0"), "historical", true));
        params.put(RECON_QUERY_PREFIX + "selectDispatchIdsInWindow", Map.of(
                "merchantId", merchantId, "supplierId", "sup_exp_0",
                "fromTime", windowStart, "toTime", windowEnd));

        List<String> twoOrders = List.of(orderId, "ord_exp_0");
        List<String> twoUsers = List.of(userId, "usr_exp_0");
        List<String> twoMerchants = List.of(merchantId, "mch_exp_0");
        List<String> twoLots = List.of("lot_exp_0", "lot_exp_1");
        List<String> twoOffers = List.of(listingId, "off_exp_0");
        List<String> twoSuppliers = List.of("sup_exp_0", "sup_exp_1");
        List<String> twoShipments = List.of("shp_exp_0", "shp_exp_1");
        List<String> twoDispatches = List.of("dsp_exp_0", "dsp_exp_1");
        List<String> twoPayments = List.of("pay_exp_0", "pay_exp_1");
        List<String> twoQuotes = List.of("quo_exp_0", "quo_exp_1");
        List<String> twoAppointments = List.of("apt_exp_0", "apt_exp_1");
        List<String> twoGeneric = List.of("id_probe_1", "id_probe_2");

        params.put(BATCH_PREFIX + "selectTradeOrdersByIds", Map.of("ids", twoOrders));
        params.put(BATCH_PREFIX + "selectPaymentOrdersByIds", Map.of("ids", twoPayments));
        params.put(BATCH_PREFIX + "selectRefundOrdersByIds", Map.of("ids", twoGeneric));
        params.put(BATCH_PREFIX + "selectPaymentVouchersByIds", Map.of("ids", twoGeneric));
        params.put(BATCH_PREFIX + "selectAfterSalesCasesByIds", Map.of("ids", twoGeneric));
        params.put(BATCH_PREFIX + "selectShipmentsByIds", Map.of("ids", twoShipments));
        params.put(BATCH_PREFIX + "selectDropshipShipmentsByOrderIds", Map.of(
                "merchantId", "mch_exp_0", "orderIds", twoOrders));
        params.put(BATCH_PREFIX + "selectFulfillmentDispatchesByIds", Map.of("ids", twoDispatches));
        params.put(BATCH_PREFIX + "selectPickupPointsByIds", Map.of("ids", twoGeneric));
        params.put(BATCH_PREFIX + "selectClearanceLotsByIds", Map.of("ids", twoLots));
        params.put(BATCH_PREFIX + "selectClearanceLotAssetsByLotIds", Map.of("lotIds", twoLots));
        params.put(BATCH_PREFIX + "selectWholesaleOffersByIds", Map.of("ids", twoOffers));
        params.put(BATCH_PREFIX + "selectInventoryItemsByIds", Map.of("ids", List.of("stk_exp_0", "stk_exp_1")));
        params.put(BATCH_PREFIX + "selectCategoriesByCodes", Map.of("codes", List.of("GENERAL", "OTHER")));
        params.put(BATCH_PREFIX + "selectMixedBatchPoliciesByIds", Map.of("ids", twoGeneric));
        params.put(BATCH_PREFIX + "selectMerchantsByIds", Map.of("ids", twoMerchants));
        params.put(BATCH_PREFIX + "selectStorefrontsByMerchantIds", Map.of("ids", twoMerchants));
        params.put(BATCH_PREFIX + "selectSuppliersByIds", Map.of("ids", twoSuppliers));
        params.put(BATCH_PREFIX + "selectUserAccountsByIds", Map.of("ids", twoUsers));
        params.put(BATCH_PREFIX + "selectQuotationsByIds", Map.of("ids", twoQuotes));
        params.put(BATCH_PREFIX + "selectAppointmentsByIds", Map.of("ids", twoAppointments));
        params.put(BATCH_PREFIX + "selectInvoiceRequestsByIds", Map.of("ids", twoGeneric));
        params.put(BATCH_PREFIX + "selectReconciliationsByIds", Map.of("ids", twoGeneric));
        params.put(BATCH_PREFIX + "selectWechatShippingSyncsByIds", Map.of("ids", twoGeneric));
        params.put(BATCH_PREFIX + "selectShipmentsByOrderIds", Map.of(
                "ownerId", userId, "orderIds", twoOrders));
        params.put(BATCH_PREFIX + "selectPaymentOrdersByOrderIds", Map.of(
                "ownerId", userId, "orderIds", twoOrders));
        params.put(BATCH_PREFIX + "selectPaymentVouchersByPaymentIds", Map.of(
                "ownerId", userId, "paymentIds", twoPayments));
        params.put(BATCH_PREFIX + "selectInvoiceRequestsByOrderIds", Map.of(
                "ownerId", userId, "orderIds", twoOrders));

        params.put(PII_PREFIX + "countPiiColumnStatus", Map.of(
                "column", PiiEncryptedColumn.ORDER_PHONE, "activePrefixPattern", "v1:k2:%"));
        params.put(PII_PREFIX + "selectStalePiiColumnBatch", Map.of(
                "column", PiiEncryptedColumn.ORDER_PHONE,
                "activePrefixPattern", "v1:k2:%",
                "afterPk", "",
                "limit", 50));
        params.put(PII_PREFIX + "updatePiiColumnValue", Map.of(
                "column", PiiEncryptedColumn.ORDER_PHONE,
                "primaryKey", orderId,
                "newValue", "v1:k2:probe",
                "previousValue", "v1:k1:probe"));

        return params;
    }
}
