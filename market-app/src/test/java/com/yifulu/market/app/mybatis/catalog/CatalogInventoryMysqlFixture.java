package com.yifulu.market.app.mybatis.catalog;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.infrastructure.mybatis.catalog.mapper.CategoryMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ClearanceLotMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.InventoryItemMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ListingMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.MixedBatchPolicyMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.StockReservationMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.WholesaleOfferMapper;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;

/**
 * 业务域 #3 真实 MySQL 8.0 临时库夹具：自动建库、执行 Flyway V1–V4 迁移、灌入高基数种子数据并在关闭时删库。
 */
public final class CatalogInventoryMysqlFixture implements AutoCloseable {
    public static final String TEMP_DB_PREFIX = "yifulu_phase2_catalog_";
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");

    private final Connection adminConnection;
    private final String tempDbName;
    private final HikariDataSource dataSource;

    private CatalogInventoryMysqlFixture(
            Connection adminConnection,
            String tempDbName,
            HikariDataSource dataSource) {
        this.adminConnection = adminConnection;
        this.tempDbName = tempDbName;
        this.dataSource = dataSource;
    }

    /** 创建专属临时库 {@code yifulu_phase2_catalog_<uuid>_test} 并执行 Flyway V1–V4 建表迁移。 */
    public static CatalogInventoryMysqlFixture openAndMigrate() throws SQLException {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String dbName = TEMP_DB_PREFIX + suffix + "_test";
        String jdbcUrl = target.prefixUrl() + dbName + target.querySuffix();
        Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password());
        try {
            recreateTempDatabase(admin, dbName);
            HikariDataSource pool = createPool(jdbcUrl, target.user(), target.password());
            try {
                MigrateResult result = Flyway.configure()
                        .dataSource(pool)
                        .locations("classpath:db/migration-v2")
                        .load()
                        .migrate();
                assertEquals(5, result.migrationsExecuted, "Flyway V1-V5 必须完整执行 5 个迁移脚本");
                assertEquals("5", result.targetSchemaVersion, "目标数据库版本必须为 5");
                return new CatalogInventoryMysqlFixture(admin, dbName, pool);
            } catch (RuntimeException ex) {
                pool.close();
                throw ex;
            }
        } catch (RuntimeException | SQLException ex) {
            dropTempDatabaseQuietly(admin, dbName);
            admin.close();
            throw ex;
        }
    }

    public HikariDataSource dataSource() {
        return dataSource;
    }

    public String tempDbName() {
        return tempDbName;
    }

    /** 灌入数百条具备真实索引选择性的基础种子数据，并刷新 InnoDB 统计信息。 */
    public SeedAnchor seedRealisticDataset() throws SQLException {
        Instant baseInstant = Instant.parse("2026-12-07T08:00:00Z");
        LocalDateTime now = LocalDateTime.ofInstant(baseInstant, ZoneOffset.UTC);
        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            seedUsersMerchantsSuppliers(conn, now);
            seedCategories(conn, now);
            seedMixedPoliciesAndInventory(conn, now);
            seedClearanceLotsAndWholesaleOffers(conn, now);
            seedListings(conn, now);
            seedReservations(conn, now);
            conn.commit();
        }
        analyzeCatalogInventoryTables();
        return new SeedAnchor(
                "u_001",
                "u_002",
                "m_001",
                "m_002",
                "m_020",
                "sup_001",
                "CAT_001",
                "inv_lot_001",
                "inv_lot_002",
                "inv_ws_001",
                "lot_001",
                "offer_001",
                "mp_001",
                "lst_ws_001",
                "res_0001",
                "res_0002",
                baseInstant,
                now);
    }

    /** 为 {@code catalog/} 下全部 44 条 SELECT/UPDATE/DELETE MappedStatement 构造真实样例参数。 */
    public static Map<String, Object> buildExplainSampleParameters(SeedAnchor anchor) {
        Map<String, Object> params = new LinkedHashMap<>();
        putCategoryParams(params, anchor);
        putListingParams(params, anchor);
        putClearanceLotParams(params, anchor);
        putMixedPolicyParams(params, anchor);
        putWholesaleOfferParams(params, anchor);
        putInventoryItemParams(params, anchor);
        putStockReservationParams(params, anchor);
        return params;
    }

    @Override
    public void close() throws SQLException {
        try {
            dataSource.close();
        } finally {
            try {
                dropTempDatabaseQuietly(adminConnection, tempDbName);
            } finally {
                adminConnection.close();
            }
        }
    }

    private void seedUsersMerchantsSuppliers(Connection conn, LocalDateTime now) throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO user_account (id, version, login_enc, login_bidx, password_hash, enabled, created_at, updated_at)
                        VALUES (?, 0, ?, ?, 'pbkdf2-sha256$210000$salt$hash', 1, ?, ?)
                        """)) {
            for (int i = 1; i <= 30; i++) {
                String uid = String.format(Locale.ROOT, "u_%03d", i);
                ps.setString(1, uid);
                ps.setString(2, "enc:login:" + uid);
                ps.setString(3, String.format(Locale.ROOT, "%064x", i));
                ps.setObject(4, now);
                ps.setObject(5, now);
                ps.addBatch();
            }
            ps.executeBatch();
        }
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO merchant (
                    id, version, owner_id, legal_name_enc, qualification_ref_enc, state,
                    reason, seller_type, created_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, ?, '', ?, ?, ?)
                """)) {
            for (int i = 1; i <= 25; i++) {
                String mid = String.format(Locale.ROOT, "m_%03d", i);
                String ownerId = String.format(Locale.ROOT, "u_%03d", i);
                String state = i <= 18 ? "ACTIVE" : (i <= 22 ? "SUSPENDED" : "REJECTED");
                String sellerType = i == 1 ? "SELF_OPERATED" : (i % 2 == 0 ? "FACTORY" : "MERCHANT");
                ps.setString(1, mid);
                ps.setString(2, ownerId);
                ps.setString(3, "enc:legal:" + mid);
                ps.setString(4, "enc:qual:" + mid);
                ps.setString(5, state);
                ps.setString(6, sellerType);
                ps.setObject(7, now);
                ps.setObject(8, now);
                ps.addBatch();
            }
            ps.executeBatch();
        }
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO supplier (id, version, merchant_id, name, state, created_at, updated_at)
                VALUES (?, 0, ?, ?, 'ACTIVE', ?, ?)
                """)) {
            for (int i = 1; i <= 10; i++) {
                String sid = String.format(Locale.ROOT, "sup_%03d", i);
                String mid = String.format(Locale.ROOT, "m_%03d", i);
                ps.setString(1, sid);
                ps.setString(2, mid);
                ps.setString(3, "代发供应商-" + i);
                ps.setObject(4, now);
                ps.setObject(5, now);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private void seedCategories(Connection conn, LocalDateTime now) throws SQLException {
        // 混合启用(10%)与停用(90%)类目，确保 ix_category_enabled_sort(enabled, sort_order, code) 具备真实选择性。
        try (PreparedStatement catPs = conn.prepareStatement("""
                INSERT INTO category (code, version, name, parent_code, sort_order, enabled, updated_at)
                VALUES (?, 0, ?, '', ?, ?, ?)
                """);
                PreparedStatement scenePs = conn.prepareStatement("""
                        INSERT INTO category_scene (category_code, scene) VALUES (?, ?)
                        """)) {
            for (int i = 1; i <= 120; i++) {
                String code = String.format(Locale.ROOT, "CAT_%03d", i);
                int enabled = i <= 12 ? 1 : 0;
                catPs.setString(1, code);
                catPs.setString(2, "测试类目-" + i);
                catPs.setInt(3, i * 10);
                catPs.setInt(4, enabled);
                catPs.setObject(5, now);
                catPs.addBatch();

                scenePs.setString(1, code);
                scenePs.setString(2, "CLEARANCE");
                scenePs.addBatch();
                scenePs.setString(1, code);
                scenePs.setString(2, "WHOLESALE");
                scenePs.addBatch();
            }
            catPs.executeBatch();
            scenePs.executeBatch();
        }
    }

    private void seedMixedPoliciesAndInventory(Connection conn, LocalDateTime now) throws SQLException {
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO mixed_batch_policy (
                    id, version, merchant_id, threshold_type, minimum_value,
                    waive_sku_minimum, quantity_unit, enabled, created_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?)
                """)) {
            for (int i = 1; i <= 60; i++) {
                String mpId = String.format(Locale.ROOT, "mp_%03d", i);
                String mid = String.format(Locale.ROOT, "m_%03d", ((i - 1) % 20) + 1);
                boolean byQty = i % 2 == 0;
                ps.setString(1, mpId);
                ps.setString(2, mid);
                ps.setString(3, byQty ? "QUANTITY" : "AMOUNT");
                ps.setLong(4, byQty ? 20L : 50_000L);
                ps.setInt(5, 1);
                ps.setString(6, byQty ? "箱" : "");
                ps.setInt(7, i <= 50 ? 1 : 0);
                ps.setObject(8, now);
                ps.setObject(9, now);
                ps.addBatch();
            }
            ps.executeBatch();
        }
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO inventory_item (
                    id, version, merchant_id, on_hand, reserved, sold,
                    replenishable, refund_restock_quota, updated_at
                ) VALUES (?, 0, ?, ?, ?, ?, ?, 0, ?)
                """)) {
            for (int i = 1; i <= 150; i++) {
                String mid = String.format(Locale.ROOT, "m_%03d", ((i - 1) % 25) + 1);
                ps.setString(1, String.format(Locale.ROOT, "inv_lot_%03d", i));
                ps.setString(2, mid);
                ps.setInt(3, i % 5 == 0 ? 3 : 20);
                ps.setInt(4, 1);
                ps.setInt(5, 5);
                ps.setInt(6, 0);
                ps.setObject(7, now);
                ps.addBatch();

                ps.setString(1, String.format(Locale.ROOT, "inv_ws_%03d", i));
                ps.setString(2, mid);
                ps.setInt(3, i % 6 == 0 ? 5 : 200);
                ps.setInt(4, 2);
                ps.setInt(5, 10);
                ps.setInt(6, 1);
                ps.setObject(7, now);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private void seedClearanceLotsAndWholesaleOffers(Connection conn, LocalDateTime now) throws SQLException {
        LocalDateTime expires = now.plusDays(30);
        try (PreparedStatement lotPs = conn.prepareStatement("""
                INSERT INTO clearance_lot (
                    id, version, merchant_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                    negotiable, disclosure_condition, disclosure_defects, disclosure_manufacture_year,
                    disclosure_public_location, disclosure_handover_terms, disclosure_after_sales_terms,
                    disclosure_policy_version, disclosure_ownership_declaration, supports_ship,
                    supports_pickup, delivery_fee_cents, expires_at, fulfillment_mode,
                    supplier_id, supplier_sku_code, supplier_cost_cents, created_at, updated_at
                ) VALUES (
                    ?, 0, ?, ?, ?, 'PIECE', 18000, 1, 'USED_EQUIPMENT', '轻微划痕', 2024,
                    '浙江宁波北仑仓', '付款后48小时内发货', '清仓商品不退不换', 'v2026.1',
                    '商家承诺权属清晰', 1, 1, 1500, ?, 'COMPANY_WAREHOUSE', NULL, '', NULL, ?, ?
                )
                """);
                PreparedStatement assetPs = conn.prepareStatement(
                        """
                                INSERT INTO clearance_lot_asset (lot_id, seq_no, asset_ref, asset_ref_norm, name, quantity, unit)
                                VALUES (?, 1, ?, ?, ?, 10, '台')
                                """);
                PreparedStatement imgPs = conn.prepareStatement("""
                        INSERT INTO clearance_lot_image (lot_id, seq_no, image_ref) VALUES (?, 1, ?)
                        """)) {
            for (int i = 1; i <= 150; i++) {
                String lotId = String.format(Locale.ROOT, "lot_%03d", i);
                String mid = String.format(Locale.ROOT, "m_%03d", ((i - 1) % 25) + 1);
                String cat = String.format(Locale.ROOT, "CAT_%03d", ((i - 1) % 12) + 1);
                lotPs.setString(1, lotId);
                lotPs.setString(2, mid);
                lotPs.setString(3, "种子清仓批次-" + i);
                lotPs.setString(4, cat);
                lotPs.setObject(5, expires);
                lotPs.setObject(6, now);
                lotPs.setObject(7, now);
                lotPs.addBatch();

                String assetRef = "AST-" + i;
                assetPs.setString(1, lotId);
                assetPs.setString(2, assetRef);
                assetPs.setString(3, assetRef);
                assetPs.setString(4, "清仓设备-" + i);
                assetPs.addBatch();

                imgPs.setString(1, lotId);
                imgPs.setString(2, "oss://public/lot/" + lotId + "/1.jpg");
                imgPs.addBatch();
            }
            lotPs.executeBatch();
            assetPs.executeBatch();
            imgPs.executeBatch();
        }
        seedWholesaleOffers(conn, now);
    }

    private void seedWholesaleOffers(Connection conn, LocalDateTime now) throws SQLException {
        try (PreparedStatement offerPs = conn.prepareStatement("""
                INSERT INTO wholesale_offer (
                    id, version, merchant_id, spu_id, sku_code, title, category_code, unit,
                    min_order_qty, purchase_step, mixed_group_id, supports_ship, supports_pickup,
                    delivery_fee_cents, description, fulfillment_mode, supplier_id,
                    supplier_sku_code, supplier_cost_cents, created_at, updated_at
                ) VALUES (
                    ?, 0, ?, ?, ?, ?, ?, '箱', 5, 5, ?, 1, 0, 800, '标准批发规格',
                    'COMPANY_WAREHOUSE', NULL, '', NULL, ?, ?
                )
                """);
                PreparedStatement tierPs = conn.prepareStatement("""
                        INSERT INTO wholesale_offer_tier (offer_id, threshold, unit_price_cents) VALUES (?, ?, ?)
                        """);
                PreparedStatement imgPs = conn.prepareStatement("""
                        INSERT INTO wholesale_offer_image (offer_id, seq_no, image_ref) VALUES (?, 1, ?)
                        """);
                PreparedStatement specPs = conn.prepareStatement("""
                        INSERT INTO wholesale_offer_spec (offer_id, spec_key, spec_value) VALUES (?, '材质', '304不锈钢')
                        """)) {
            for (int i = 1; i <= 150; i++) {
                String offerId = String.format(Locale.ROOT, "offer_%03d", i);
                String mid = String.format(Locale.ROOT, "m_%03d", ((i - 1) % 25) + 1);
                String spuId = String.format(Locale.ROOT, "SPU_%03d", ((i - 1) % 30) + 1);
                String cat = String.format(Locale.ROOT, "CAT_%03d", ((i - 1) % 12) + 1);
                String mpId = i <= 60 ? String.format(Locale.ROOT, "mp_%03d", i) : null;
                offerPs.setString(1, offerId);
                offerPs.setString(2, mid);
                offerPs.setString(3, spuId);
                offerPs.setString(4, "SKU-" + i);
                offerPs.setString(5, "种子批发商品-" + i);
                offerPs.setString(6, cat);
                offerPs.setString(7, mpId);
                offerPs.setObject(8, now);
                offerPs.setObject(9, now);
                offerPs.addBatch();

                tierPs.setString(1, offerId);
                tierPs.setInt(2, 1);
                tierPs.setLong(3, 4500L);
                tierPs.addBatch();
                tierPs.setString(1, offerId);
                tierPs.setInt(2, 20);
                tierPs.setLong(3, 3900L);
                tierPs.addBatch();

                imgPs.setString(1, offerId);
                imgPs.setString(2, "oss://public/offer/" + offerId + "/1.jpg");
                imgPs.addBatch();

                specPs.setString(1, offerId);
                specPs.addBatch();
            }
            offerPs.executeBatch();
            tierPs.executeBatch();
            imgPs.executeBatch();
            specPs.executeBatch();
        }
    }

    private void seedListings(Connection conn, LocalDateTime now) throws SQLException {
        String[] states = {"PUBLISHED", "PENDING_REVIEW", "REJECTED", "SUSPENDED"};
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO listing (
                    id, version, merchant_id, scene, target_id, stock_id, spu_id,
                    category_code, title, min_price_cents, content_version, state,
                    review_reason, published_at, created_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, '', ?, ?, ?)
                """)) {
            for (int i = 1; i <= 150; i++) {
                String mid = String.format(Locale.ROOT, "m_%03d", ((i - 1) % 25) + 1);
                String cat = String.format(Locale.ROOT, "CAT_%03d", ((i - 1) % 12) + 1);
                String state = states[(i - 1) % states.length];
                LocalDateTime pubTs = "PUBLISHED".equals(state) ? now.minusMinutes(i) : null;
                LocalDateTime updTs = now.minusMinutes(i);

                ps.setString(1, String.format(Locale.ROOT, "lst_lot_%03d", i));
                ps.setString(2, mid);
                ps.setString(3, "CLEARANCE");
                ps.setString(4, String.format(Locale.ROOT, "lot_%03d", i));
                ps.setString(5, String.format(Locale.ROOT, "inv_lot_%03d", i));
                ps.setString(6, "");
                ps.setString(7, cat);
                ps.setString(8, "种子清仓挂牌-" + i);
                ps.setLong(9, 18_000L + i * 100L);
                ps.setString(10, state);
                ps.setObject(11, pubTs);
                ps.setObject(12, updTs);
                ps.setObject(13, updTs);
                ps.addBatch();

                ps.setString(1, String.format(Locale.ROOT, "lst_ws_%03d", i));
                ps.setString(2, mid);
                ps.setString(3, "WHOLESALE");
                ps.setString(4, String.format(Locale.ROOT, "offer_%03d", i));
                ps.setString(5, String.format(Locale.ROOT, "inv_ws_%03d", i));
                ps.setString(6, String.format(Locale.ROOT, "SPU_%03d", ((i - 1) % 30) + 1));
                ps.setString(7, cat);
                ps.setString(8, "种子批发挂牌-" + i);
                ps.setLong(9, 3_900L + i * 50L);
                ps.setString(10, state);
                ps.setObject(11, pubTs);
                ps.setObject(12, updTs);
                ps.setObject(13, updTs);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private void seedReservations(Connection conn, LocalDateTime now) throws SQLException {
        try (PreparedStatement resPs = conn.prepareStatement(
                """
                        INSERT INTO stock_reservation (id, version, owner_id, merchant_id, expires_at, state, created_at, updated_at)
                        VALUES (?, 0, ?, ?, ?, ?, ?, ?)
                        """);
                PreparedStatement linePs = conn.prepareStatement("""
                        INSERT INTO stock_reservation_line (reservation_id, stock_id, quantity) VALUES (?, ?, 1)
                        """)) {
            for (int i = 1; i <= 240; i++) {
                String resId = String.format(Locale.ROOT, "res_%04d", i);
                String ownerId = String.format(Locale.ROOT, "u_%03d", ((i - 1) % 30) + 1);
                String mid = String.format(Locale.ROOT, "m_%03d", ((i - 1) % 25) + 1);
                String state;
                LocalDateTime expiresAt;
                if (i <= 20) {
                    state = "RESERVED";
                    expiresAt = now.minusMinutes(30L - i);
                } else if (i <= 80) {
                    state = "RESERVED";
                    expiresAt = now.plusMinutes(i);
                } else if (i <= 160) {
                    state = "CONFIRMED";
                    expiresAt = now.minusHours(2);
                } else {
                    state = "RELEASED";
                    expiresAt = now.minusHours(3);
                }
                resPs.setString(1, resId);
                resPs.setString(2, ownerId);
                resPs.setString(3, mid);
                resPs.setObject(4, expiresAt);
                resPs.setString(5, state);
                resPs.setObject(6, now);
                resPs.setObject(7, now);
                resPs.addBatch();

                String stockId = String.format(Locale.ROOT, "inv_ws_%03d", ((i - 1) % 150) + 1);
                linePs.setString(1, resId);
                linePs.setString(2, stockId);
                linePs.addBatch();
            }
            resPs.executeBatch();
            linePs.executeBatch();
        }
    }

    private void analyzeCatalogInventoryTables() throws SQLException {
        List<String> tables = List.of(
                "user_account", "merchant", "supplier",
                "category", "category_scene",
                "inventory_item", "listing",
                "clearance_lot", "clearance_lot_asset", "clearance_lot_image",
                "mixed_batch_policy",
                "wholesale_offer", "wholesale_offer_tier", "wholesale_offer_image", "wholesale_offer_spec",
                "stock_reservation", "stock_reservation_line");
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            for (String table : tables) {
                stmt.execute("ANALYZE TABLE " + table);
            }
        }
    }

    private static void putCategoryParams(Map<String, Object> params, SeedAnchor anchor) {
        String prefix = CategoryMapper.class.getName() + ".";
        params.put(prefix + "selectByCode", Map.of("code", anchor.categoryCode()));
        params.put(prefix + "selectEnabled", Map.of());
        params.put(prefix + "selectScenesByCategoryCode", Map.of("categoryCode", anchor.categoryCode()));
        params.put(prefix + "selectScenesByCategoryCodes", Map.of("categoryCodes", List.of("CAT_001", "CAT_002")));
        params.put(prefix + "updateCategoryOptimistic", Map.of(
                "code", anchor.categoryCode(),
                "name", "更新名称",
                "parentCode", "",
                "sortOrder", 10,
                "enabled", 1,
                "expectedVersion", 0L));
        params.put(prefix + "deleteScenesByCategoryCode", Map.of("categoryCode", anchor.categoryCode()));
    }

    private static void putListingParams(Map<String, Object> params, SeedAnchor anchor) {
        String prefix = ListingMapper.class.getName() + ".";
        params.put(prefix + "selectById", Map.of("id", anchor.listingId()));
        params.put(prefix + "selectByIdForUpdate", Map.of("id", anchor.listingId()));
        var projectionParams = new LinkedHashMap<String, Object>();
        projectionParams.put("id", anchor.listingId());
        projectionParams.put("stockId", anchor.inventoryLotId());
        projectionParams.put("spuId", "SPU_001");
        projectionParams.put("categoryCode", anchor.categoryCode());
        projectionParams.put("title", "更新标题");
        projectionParams.put("minPriceCents", 3900L);
        projectionParams.put("contentVersion", 1L);
        projectionParams.put("state", "PUBLISHED");
        projectionParams.put("reviewReason", "ok");
        projectionParams.put("publishedAt", anchor.now());
        projectionParams.put("version", 1L);
        params.put(prefix + "updateListingProjectionById", projectionParams);
        params.put(prefix + "updateListingStateOptimistic", Map.of(
                "id", anchor.listingId(),
                "contentVersion", 1L,
                "state", "PUBLISHED",
                "reviewReason", "ok",
                "publishedAt", anchor.now(),
                "expectedVersion", 0L));
        params.put(prefix + "updateListingFullOptimistic", Map.of(
                "id", anchor.listingId(),
                "spuId", "SPU_001",
                "categoryCode", anchor.categoryCode(),
                "title", "更新标题",
                "minPriceCents", 3900L,
                "contentVersion", 1L,
                "state", "PUBLISHED",
                "reviewReason", "ok",
                "publishedAt", anchor.now(),
                "expectedVersion", 0L));
        params.put(prefix + "selectByMerchantAndState", Map.of(
                "merchantId", anchor.merchantId(),
                "state", "PUBLISHED",
                "scene", "WHOLESALE",
                "limit", 20,
                "offset", 0));
        params.put(prefix + "selectForPlatformReviewByState", Map.of(
                "state", "PENDING_REVIEW",
                "limit", 20,
                "offset", 0));
        params.put(prefix + "selectForPlatformReviewByStateAndScene", Map.of(
                "state", "PENDING_REVIEW",
                "scene", "CLEARANCE",
                "limit", 20,
                "offset", 0));
        params.put(prefix + "selectPublishedCatalog", Map.of(
                "scene", "WHOLESALE",
                "categoryCode", anchor.categoryCode(),
                "spuId", "SPU_001",
                "limit", 20,
                "offset", 0));
    }

    private static void putClearanceLotParams(Map<String, Object> params, SeedAnchor anchor) {
        String prefix = ClearanceLotMapper.class.getName() + ".";
        params.put(prefix + "selectById", Map.of("id", anchor.lotId()));
        params.put(prefix + "selectByIdAndMerchantId",
                Map.of("id", anchor.lotId(), "merchantId", anchor.merchantId()));
        params.put(prefix + "selectAssetsByLotId", Map.of("lotId", anchor.lotId()));
        params.put(prefix + "selectImagesByLotId", Map.of("lotId", anchor.lotId()));
        var updateParams = new LinkedHashMap<String, Object>();
        updateParams.put("id", anchor.lotId());
        updateParams.put("title", "更新清仓");
        updateParams.put("categoryCode", anchor.categoryCode());
        updateParams.put("saleMode", "PIECE");
        updateParams.put("unitOrLotPriceCents", 18_000L);
        updateParams.put("negotiable", 1);
        updateParams.put("disclosureCondition", "USED_EQUIPMENT");
        updateParams.put("disclosureDefects", "轻微划痕");
        updateParams.put("disclosureManufactureYear", 2024);
        updateParams.put("disclosurePublicLocation", "浙江宁波");
        updateParams.put("disclosureHandoverTerms", "48小时内发货");
        updateParams.put("disclosureAfterSalesTerms", "不退不换");
        updateParams.put("disclosurePolicyVersion", "v2026.1");
        updateParams.put("disclosureOwnershipDeclaration", "权属清晰");
        updateParams.put("supportsShip", 1);
        updateParams.put("supportsPickup", 1);
        updateParams.put("deliveryFeeCents", 1500L);
        updateParams.put("expiresAt", anchor.now().plusDays(15));
        updateParams.put("fulfillmentMode", "COMPANY_WAREHOUSE");
        updateParams.put("supplierId", null);
        updateParams.put("supplierSkuCode", "");
        updateParams.put("supplierCostCents", null);
        updateParams.put("expectedVersion", 0L);
        params.put(prefix + "updateLotOptimistic", updateParams);
        params.put(prefix + "deleteAssetsByLotId", Map.of("lotId", anchor.lotId()));
        params.put(prefix + "deleteImagesByLotId", Map.of("lotId", anchor.lotId()));
    }

    private static void putMixedPolicyParams(Map<String, Object> params, SeedAnchor anchor) {
        String prefix = MixedBatchPolicyMapper.class.getName() + ".";
        params.put(prefix + "selectById", Map.of("id", anchor.mixedPolicyId()));
        params.put(prefix + "selectByIdAndMerchantId",
                Map.of("id", anchor.mixedPolicyId(), "merchantId", anchor.merchantId()));
        params.put(prefix + "updatePolicyOptimistic", Map.of(
                "id", anchor.mixedPolicyId(),
                "thresholdType", "AMOUNT",
                "minimumValue", 60_000L,
                "waiveSkuMinimum", 1,
                "quantityUnit", "",
                "enabled", 1,
                "expectedVersion", 0L));
    }

    private static void putWholesaleOfferParams(Map<String, Object> params, SeedAnchor anchor) {
        String prefix = WholesaleOfferMapper.class.getName() + ".";
        params.put(prefix + "selectById", Map.of("id", anchor.offerId()));
        params.put(prefix + "selectByIdAndMerchantId",
                Map.of("id", anchor.offerId(), "merchantId", anchor.merchantId()));
        params.put(prefix + "selectTiersByOfferId", Map.of("offerId", anchor.offerId()));
        params.put(prefix + "selectImagesByOfferId", Map.of("offerId", anchor.offerId()));
        params.put(prefix + "selectSpecsByOfferId", Map.of("offerId", anchor.offerId()));
        var updateParams = new LinkedHashMap<String, Object>();
        updateParams.put("id", anchor.offerId());
        updateParams.put("spuId", "SPU_001");
        updateParams.put("skuCode", "SKU-1");
        updateParams.put("title", "更新批发");
        updateParams.put("categoryCode", anchor.categoryCode());
        updateParams.put("unit", "箱");
        updateParams.put("minOrderQty", 5);
        updateParams.put("purchaseStep", 5);
        updateParams.put("mixedGroupId", anchor.mixedPolicyId());
        updateParams.put("supportsShip", 1);
        updateParams.put("supportsPickup", 0);
        updateParams.put("deliveryFeeCents", 800L);
        updateParams.put("description", "更新规格说明");
        updateParams.put("fulfillmentMode", "COMPANY_WAREHOUSE");
        updateParams.put("supplierId", null);
        updateParams.put("supplierSkuCode", "");
        updateParams.put("supplierCostCents", null);
        updateParams.put("expectedVersion", 0L);
        params.put(prefix + "updateOfferOptimistic", updateParams);
        params.put(prefix + "deleteTiersByOfferId", Map.of("offerId", anchor.offerId()));
        params.put(prefix + "deleteImagesByOfferId", Map.of("offerId", anchor.offerId()));
        params.put(prefix + "deleteSpecsByOfferId", Map.of("offerId", anchor.offerId()));
    }

    private static void putInventoryItemParams(Map<String, Object> params, SeedAnchor anchor) {
        String prefix = InventoryItemMapper.class.getName() + ".";
        params.put(prefix + "selectById", Map.of("id", anchor.inventoryLotId()));
        params.put(prefix + "selectByIdForUpdate", Map.of("id", anchor.inventoryLotId()));
        params.put(prefix + "selectByIdsForUpdate",
                Map.of("ids", List.of(anchor.inventoryLotId(), anchor.inventoryLotId2())));
        params.put(prefix + "updateItemOptimistic", Map.of(
                "id", anchor.inventoryLotId(),
                "onHand", 20,
                "reserved", 2,
                "sold", 5,
                "replenishable", 0,
                "refundRestockQuota", 0,
                "expectedVersion", 0L));
        params.put(prefix + "selectLowStockByMerchant", Map.of(
                "merchantId", anchor.merchantId(),
                "threshold", 10,
                "limit", 20));
    }

    private static void putStockReservationParams(Map<String, Object> params, SeedAnchor anchor) {
        String prefix = StockReservationMapper.class.getName() + ".";
        params.put(prefix + "selectById", Map.of("id", anchor.reservationId()));
        params.put(prefix + "selectByIdForUpdate", Map.of("id", anchor.reservationId()));
        params.put(prefix + "selectLinesByReservationId", Map.of("reservationId", anchor.reservationId()));
        params.put(prefix + "selectLinesByReservationIdForUpdate", Map.of("reservationId", anchor.reservationId()));
        params.put(prefix + "selectLinesByReservationIds",
                Map.of("reservationIds", List.of(anchor.reservationId(), anchor.reservationId2())));
        params.put(prefix + "selectExpiredActiveReservations", Map.of(
                "now", anchor.now(),
                "limit", 20));
        params.put(prefix + "updateReservationOptimistic", Map.of(
                "id", anchor.reservationId(),
                "expiresAt", anchor.now().plusMinutes(15),
                "state", "RELEASED",
                "expectedVersion", 0L));
    }

    private static MysqlTarget resolveMysqlTarget() {
        String rawUrl = System.getenv("MYSQL_TEST_URL");
        if (rawUrl == null || rawUrl.isBlank()) {
            rawUrl = "jdbc:mysql://127.0.0.1:3306/?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        }
        Matcher matcher = JDBC_BASE_PATTERN.matcher(rawUrl);
        assertTrue(matcher.matches(), "非法 MySQL JDBC URL: " + rawUrl);
        String prefix = matcher.group(1);
        String querySuffix = matcher.group(3) == null
                ? "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
                : matcher.group(3);
        String user = System.getenv("MYSQL_TEST_USER");
        if (user == null || user.isBlank()) {
            user = "root";
        }
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        if (password == null) {
            password = System.getenv("MYSQL_PWD");
        }
        if (password == null) {
            throw new IllegalStateException("请通过环境变量 MYSQL_TEST_PASSWORD 或 MYSQL_PWD 传入本机 MySQL 密码");
        }
        return new MysqlTarget(prefix + querySuffix, prefix, querySuffix, user, password);
    }

    private static HikariDataSource createPool(String jdbcUrl, String user, String password) {
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(user);
        config.setPassword(password);
        // 支撑 8 线程 CyclicBarrier 真并发事务同时持有独立数据库连接。
        config.setMaximumPoolSize(14);
        config.setMinimumIdle(2);
        return new HikariDataSource(config);
    }

    private static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("拒绝操作非专属临时测试库: " + dbName);
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            stmt.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    private static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            return;
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (SQLException ignored) {
        }
    }

    public record SeedAnchor(
            String buyerId,
            String buyerId2,
            String merchantId,
            String otherMerchantId,
            String suspendedMerchantId,
            String supplierId,
            String categoryCode,
            String inventoryLotId,
            String inventoryLotId2,
            String inventoryWholesaleId,
            String lotId,
            String offerId,
            String mixedPolicyId,
            String listingId,
            String reservationId,
            String reservationId2,
            Instant baseInstant,
            LocalDateTime now) {}

    private record MysqlTarget(
            String adminJdbcUrl,
            String prefixUrl,
            String querySuffix,
            String user,
            String password) {}
}
