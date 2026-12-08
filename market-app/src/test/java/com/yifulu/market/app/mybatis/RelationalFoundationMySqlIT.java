package com.yifulu.market.app.mybatis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.FoundationProbeMapper;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.MyBatisExplainGate;
import com.yifulu.market.infrastructure.mybatis.MyBatisGuardException;
import com.yifulu.market.infrastructure.mybatis.row.DashboardAmountSummaryRow;
import com.yifulu.market.infrastructure.mybatis.row.MeRoleBindingRow;
import com.yifulu.market.infrastructure.mybatis.row.MeSupplierRow;
import com.yifulu.market.infrastructure.mybatis.row.PaymentOrderRow;
import com.yifulu.market.infrastructure.mybatis.row.PickupPointRow;
import com.yifulu.market.infrastructure.mybatis.row.ShipmentSummaryRow;
import com.yifulu.market.infrastructure.mybatis.row.SupplierReconciliationRow;
import com.yifulu.market.infrastructure.mybatis.row.TradeOrderSummaryRow;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;

/**
 * 阶段 2 关系型底座真实 MySQL 8.0 集成验证。
 *
 * <p>自动创建专属临时库 {@code yifulu_phase2_foundation_<uuid>_test} 并在 {@code finally} 强制删除：
 * <ol>
 *   <li>Flyway 实跑 {@code db/migration-v2/} 全部 4 个迁移，校验全部 38 个聚合表及子表创建成功、
 *       全库零浮点列、零 legacy/historical 列、全部可变聚合表含 {@code version BIGINT NOT NULL}；</li>
 *   <li>灌入数百至上千行真实基数种子数据并执行 {@code ANALYZE TABLE}；</li>
 *   <li>验证 {@link FoundationProbeMapper} 全量读写、字段级 AES-GCM AAD 跨行攻击拦截、盲索引精确查询与乐观锁冲突；</li>
 *   <li>执行 {@link MyBatisExplainGate} 全量 {@code EXPLAIN FORMAT=JSON} 零全表扫描门禁及反例自验。</li>
 * </ol>
 */
class RelationalFoundationMySqlIT {
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");
    private static final String TEMP_DB_PREFIX = "yifulu_phase2_foundation_";
    private static final String AES_KEY_1_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String AES_KEY_2_HEX = "f0e1d2c3b4a5968778695a4b3c2d1e0f0f1e2d3c4b5a69788796a5b4c3d2e1f0";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";

    private static final Set<String> ALL_38_AGGREGATE_TABLES = Set.of(
            "user_account", "user_session", "role_definition", "role_binding", "permission_revision",
            "merchant", "storefront", "pickup_point", "supplier",
            "category", "inventory_item", "listing", "clearance_lot", "mixed_batch_policy",
            "wholesale_offer", "stock_reservation", "cart", "quotation", "checkout_quote",
            "trade_order", "payment_order", "payment_voucher", "refund_order", "fulfillment_dispatch",
            "shipment", "wechat_shipping_sync", "after_sales_case", "invoice_profile", "invoice_request",
            "appointment", "evidence", "review_record", "reconciliation", "command_receipt",
            "outbox_event", "inbox_entry", "audit_log", "scheduler_lease");

    @Test
    void flywayV2SchemaCryptoReadWriteOptimisticLockAndExplainGateOnRealMysql() throws Exception {
        MysqlTarget target = resolveMysqlTarget();
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String tempDb = TEMP_DB_PREFIX + suffix + "_test";
        String tempJdbcUrl = target.prefixUrl() + tempDb + target.querySuffix();

        try (Connection admin = DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password())) {
            recreateTempDatabase(admin, tempDb);
            try (HikariDataSource dataSource = createPool(tempJdbcUrl, target.user(), target.password())) {
                // 1) 执行 Flyway db/migration-v2 迁移并核验全库表结构不变量
                MigrateResult migrateResult = Flyway.configure()
                        .dataSource(dataSource)
                        .locations("classpath:db/migration-v2")
                        .load()
                        .migrate();
                assertEquals(5, migrateResult.migrationsExecuted);
                assertEquals("5", migrateResult.targetSchemaVersion);
                verifySchemaInvariants(dataSource);

                // 2) 初始化字段级加密与盲索引组件（双密钥环 + 独立 HMAC 密钥）
                FieldCipher cipher = FieldCipher.fromKeyringSpec(
                        "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
                BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
                var cryptoSupport = new FieldCryptoSupport(cipher, hasher);

                // 3) 写入触发真实索引选择的种子数据集并刷新 InnoDB 统计信息
                SeedAnchor anchor = seedRealisticDataset(dataSource, cryptoSupport);
                analyzeSeededTables(dataSource);

                // 4) 构建受控 MyBatis SqlSessionFactory 并验证全量业务读写、AAD 跨行攻击拦截与乐观锁
                SqlSessionFactory sessionFactory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                        dataSource, List.of(FoundationProbeMapper.class));
                verifyMapperReadWriteCryptoAndOptimisticLock(sessionFactory, dataSource, cryptoSupport, anchor);

                // 5) 对全部 15 条 FoundationProbeMapper 语句运行真实 MySQL EXPLAIN 补偿门禁
                Map<String, Object> sampleParams = buildExplainSampleParameters(anchor);
                MyBatisExplainGate.ExplainReport report = MyBatisExplainGate.verifyAll(
                        sessionFactory, dataSource, sampleParams);
                assertEquals(15, report.statements().size(), "全部 15 条 SELECT/UPDATE/DELETE 语句必须逐一通过 EXPLAIN");
                assertExpectedIndexHits(report);

                // 6) 领域边界持久化回归：微信发货全状态、红票待核验可空金额、64 位 keyId 下满长度中文密文落库
                verifyDomainBoundaryPersistence(dataSource, anchor);

                // 7) 门禁反例自验：列名拼写错误、主查询及子查询/派生表全表扫描必须被 MyBatisExplainGate 真实拦停
                verifyExplainGateCatchesBrokenSqlAndFullTableScan(dataSource, anchor);
            } finally {
                dropTempDatabaseQuietly(admin, tempDb);
            }
        }
    }

    private static void verifySchemaInvariants(HikariDataSource dataSource) throws SQLException {
        Set<String> tables = new LinkedHashSet<>();
        List<String> floatingColumns = new ArrayList<>();
        List<String> legacyColumns = new ArrayList<>();
        List<String> nonBigintCentsColumns = new ArrayList<>();
        Set<String> tablesWithBigintVersion = new LinkedHashSet<>();

        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            try (ResultSet rs = stmt.executeQuery(
                    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()")) {
                while (rs.next()) {
                    tables.add(rs.getString(1).toLowerCase(Locale.ROOT));
                }
            }
            assertFalse(tables.contains("aggregate_snapshot"), "V2 架构必须彻底取消 aggregate_snapshot 表");
            assertTrue(tables.contains("unique_claim"), "必须包含通用 unique_claim 兜底表");
            for (String requiredTable : ALL_38_AGGREGATE_TABLES) {
                assertTrue(tables.contains(requiredTable), "缺少聚合主表: " + requiredTable);
            }
            for (String tableName : tables) {
                assertFalse(tableName.contains("legacy") || tableName.contains("historical"),
                        "V2 禁止存在 legacy/historical 表: " + tableName);
            }

            try (ResultSet rs = stmt.executeQuery("""
                    SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE
                    FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                    """)) {
                while (rs.next()) {
                    String table = rs.getString(1).toLowerCase(Locale.ROOT);
                    String column = rs.getString(2).toLowerCase(Locale.ROOT);
                    String dataType = rs.getString(3).toLowerCase(Locale.ROOT);
                    String nullable = rs.getString(4);
                    if (Set.of("float", "double", "decimal").contains(dataType)) {
                        floatingColumns.add(table + "." + column + ":" + dataType);
                    }
                    if (column.contains("legacy") || column.contains("historical")) {
                        legacyColumns.add(table + "." + column);
                    }
                    if (column.endsWith("_cents") && !"bigint".equals(dataType)) {
                        nonBigintCentsColumns.add(table + "." + column + ":" + dataType);
                    }
                    if ("version".equals(column) && "bigint".equals(dataType) && "NO".equals(nullable)) {
                        tablesWithBigintVersion.add(table);
                    }
                }
            }
        }
        assertTrue(floatingColumns.isEmpty(), "全库禁止浮点/DECIMAL 金额列: " + floatingColumns);
        assertTrue(legacyColumns.isEmpty(), "V2 禁止残留 legacy/historical 列: " + legacyColumns);
        assertTrue(nonBigintCentsColumns.isEmpty(), "所有 *_cents 列必须为 BIGINT: " + nonBigintCentsColumns);
        for (String aggregateTable : ALL_38_AGGREGATE_TABLES) {
            assertTrue(tablesWithBigintVersion.contains(aggregateTable),
                    "聚合根表缺少 BIGINT NOT NULL 乐观锁 version 列: " + aggregateTable);
        }
    }

    private static SeedAnchor seedRealisticDataset(
            HikariDataSource dataSource, FieldCryptoSupport crypto) throws SQLException {
        LocalDateTime now = LocalDateTime.of(2026, 12, 5, 10, 0, 0);
        LocalDateTime sevenDaysAgo = now.minusDays(7);
        String targetUserId = "u_001";
        String targetMerchantId = "m_001";
        String targetSupplierId = "sup_001";
        String targetOrderId = "ord_0001";
        String otherOrderId = "ord_0002";
        String targetPhone = "13857409988";
        String targetPhoneBidx = crypto.blindIndex(BlindIndexScope.PHONE, targetPhone);
        String targetRevokedSessionId = String.format(Locale.ROOT, "%064x", 1);

        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            seedUsersRolesMerchantsAndSuppliers(conn, crypto, now);
            seedPickupPoints(conn, crypto, now);
            seedOrdersPaymentsShipmentsAndDispatches(conn, crypto, now, targetOrderId, targetPhone, targetPhoneBidx);
            seedRevokedSessions(conn, now);
            conn.commit();
        }

        return new SeedAnchor(
                targetUserId, targetMerchantId, targetSupplierId, targetOrderId, otherOrderId,
                targetPhone, targetPhoneBidx, targetRevokedSessionId, sevenDaysAgo, now);
    }

    private static void seedUsersRolesMerchantsAndSuppliers(
            Connection conn, FieldCryptoSupport crypto, LocalDateTime now) throws SQLException {
        Timestamp tsNow = Timestamp.valueOf(now);
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO user_account (id, version, login_enc, login_bidx, password_hash, enabled, created_at, updated_at)
                        VALUES (?, 0, ?, ?, 'pbkdf2-sha256$210000$salt$hash', 1, ?, ?)
                        """)) {
            for (int idx = 1; idx <= 60; idx++) {
                String uid = String.format(Locale.ROOT, "u_%03d", idx);
                String login = "user_" + idx + "@yifulu.cn";
                var enc = crypto.encryptWithBlindIndex("user_account", uid, "login_enc", BlindIndexScope.LOGIN, login);
                ps.setString(1, uid);
                ps.setString(2, enc.ciphertext());
                ps.setString(3, enc.blindIndex());
                ps.setTimestamp(4, tsNow);
                ps.setTimestamp(5, tsNow);
                ps.addBatch();
            }
            ps.executeBatch();
        }
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO role_definition (id, version, scope_type, scope_id, code, name, enabled, created_at, updated_at)
                        VALUES (?, 0, ?, ?, ?, ?, 1, ?, ?)
                        """)) {
            for (int idx = 1; idx <= 20; idx++) {
                String roleId = String.format(Locale.ROOT, "role_%03d", idx);
                String scopeType = idx == 1 ? "PLATFORM" : "MERCHANT";
                String scopeId = idx == 1 ? "" : String.format(Locale.ROOT, "m_%03d", idx);
                ps.setString(1, roleId);
                ps.setString(2, scopeType);
                ps.setString(3, scopeId);
                ps.setString(4, idx == 1 ? "PLATFORM_ADMIN" : "MERCHANT_OPS_" + idx);
                ps.setString(5, "角色_" + idx);
                ps.setTimestamp(6, tsNow);
                ps.setTimestamp(7, tsNow);
                ps.addBatch();
            }
            ps.executeBatch();
        }
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO role_binding (id, version, user_id, scope_type, scope_id, role_id, enabled, created_at, updated_at)
                        VALUES (?, 0, ?, ?, ?, ?, 1, ?, ?)
                        """)) {
            int bindingSeq = 1;
            for (int uIdx = 1; uIdx <= 60; uIdx++) {
                String uid = String.format(Locale.ROOT, "u_%03d", uIdx);
                for (int rIdx = 1; rIdx <= 3; rIdx++) {
                    int roleNum = ((uIdx + rIdx - 2) % 20) + 1;
                    String roleId = String.format(Locale.ROOT, "role_%03d", roleNum);
                    String scopeType = roleNum == 1 ? "PLATFORM" : "MERCHANT";
                    String scopeId = roleNum == 1 ? "" : String.format(Locale.ROOT, "m_%03d", roleNum);
                    ps.setString(1, String.format(Locale.ROOT, "rb_%04d", bindingSeq++));
                    ps.setString(2, uid);
                    ps.setString(3, scopeType);
                    ps.setString(4, scopeId);
                    ps.setString(5, roleId);
                    ps.setTimestamp(6, tsNow);
                    ps.setTimestamp(7, tsNow);
                    ps.addBatch();
                }
            }
            ps.executeBatch();
        }
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO merchant (id, version, owner_id, legal_name_enc, qualification_ref_enc, state, payee_ref_enc, payee_ref_bidx, seller_type, created_at, updated_at)
                        VALUES (?, 0, ?, ?, ?, 'ACTIVE', ?, ?, 'SELF_OPERATED', ?, ?)
                        """)) {
            for (int idx = 1; idx <= 20; idx++) {
                String mid = String.format(Locale.ROOT, "m_%03d", idx);
                String ownerId = String.format(Locale.ROOT, "u_%03d", idx);
                var payee = crypto.encryptWithBlindIndex(
                        "merchant", mid, "payee_ref_enc", BlindIndexScope.PAYEE_REF, "PAYEE-" + mid);
                ps.setString(1, mid);
                ps.setString(2, ownerId);
                ps.setString(3, crypto.encryptField("merchant", mid, "legal_name_enc", "易富路自营主体" + idx));
                ps.setString(4, crypto.encryptField("merchant", mid, "qualification_ref_enc", "QUAL-" + mid));
                ps.setString(5, payee.ciphertext());
                ps.setString(6, payee.blindIndex());
                ps.setTimestamp(7, tsNow);
                ps.setTimestamp(8, tsNow);
                ps.addBatch();
            }
            ps.executeBatch();
        }
        try (PreparedStatement supPs = conn.prepareStatement(
                """
                        INSERT INTO supplier (id, version, merchant_id, name, contact_name_enc, contact_phone_enc, state, created_at, updated_at)
                        VALUES (?, 0, ?, ?, ?, ?, 'ACTIVE', ?, ?)
                        """);
                PreparedStatement memPs = conn.prepareStatement("""
                        INSERT INTO supplier_member (supplier_id, user_id, created_at) VALUES (?, ?, ?)
                        """)) {
            for (int idx = 1; idx <= 20; idx++) {
                String supId = String.format(Locale.ROOT, "sup_%03d", idx);
                String mid = String.format(Locale.ROOT, "m_%03d", idx);
                supPs.setString(1, supId);
                supPs.setString(2, mid);
                supPs.setString(3, "慈溪代发工厂_" + idx);
                supPs.setString(4, crypto.encryptField("supplier", supId, "contact_name_enc", "林工_" + idx));
                supPs.setString(5, crypto.encryptField("supplier", supId, "contact_phone_enc",
                        "1390000" + String.format(Locale.ROOT, "%04d", idx)));
                supPs.setTimestamp(6, tsNow);
                supPs.setTimestamp(7, tsNow);
                supPs.addBatch();

                for (int offset = 0; offset < 3; offset++) {
                    String memberUid = String.format(Locale.ROOT, "u_%03d", ((idx - 1 + offset * 20) % 60) + 1);
                    memPs.setString(1, supId);
                    memPs.setString(2, memberUid);
                    memPs.setTimestamp(3, tsNow);
                    memPs.addBatch();
                }
            }
            supPs.executeBatch();
            memPs.executeBatch();
        }
    }

    private static void seedPickupPoints(
            Connection conn, FieldCryptoSupport crypto, LocalDateTime now) throws SQLException {
        Timestamp tsNow = Timestamp.valueOf(now);
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO pickup_point (id, version, merchant_id, name, address_enc, contact_phone_enc, business_hours, enabled, updated_at)
                        VALUES (?, 0, ?, ?, ?, ?, '09:00-18:00', ?, ?)
                        """)) {
            for (int idx = 1; idx <= 600; idx++) {
                String ppId = String.format(Locale.ROOT, "pp_%04d", idx);
                String mid = String.format(Locale.ROOT, "m_%03d", ((idx - 1) % 20) + 1);
                ps.setString(1, ppId);
                ps.setString(2, mid);
                ps.setString(3, "直营自提仓_" + idx);
                ps.setString(4, crypto.encryptField("pickup_point", ppId, "address_enc", "宁波市鄞州区天童路" + idx + "号"));
                ps.setString(5, crypto.encryptField("pickup_point", ppId, "contact_phone_enc",
                        "0574-8800" + String.format(Locale.ROOT, "%04d", idx)));
                ps.setInt(6, idx % 10 == 0 ? 0 : 1);
                ps.setTimestamp(7, tsNow);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void seedOrdersPaymentsShipmentsAndDispatches(
            Connection conn,
            FieldCryptoSupport crypto,
            LocalDateTime now,
            String targetOrderId,
            String targetPhone,
            String targetPhoneBidx) throws SQLException {
        try (PreparedStatement ordPs = conn.prepareStatement(
                """
                        INSERT INTO trade_order (
                            id, version, owner_id, merchant_id, scene, seller_type, goods_cents, freight_cents, total_cents,
                            delivery_method, receiver_enc, phone_enc, phone_bidx, address_enc, payee_ref_enc,
                            state, payment_state, paid_at, created_at, expires_at, updated_at)
                        VALUES (?, 0, ?, ?, 'WHOLESALE', 'SELF_OPERATED', ?, 500, ?, 'SHIP', ?, ?, ?, ?, ?, ?, 'PAID', ?, ?, ?, ?)
                        """);
                PreparedStatement payPs = conn.prepareStatement("""
                        INSERT INTO payment_order (
                            id, version, owner_id, merchant_id, order_id, channel, payee_ref_enc, payee_ref_bidx,
                            amount_cents, refunded_cents, state, paid_at, created_at, updated_at)
                        VALUES (?, 0, ?, ?, ?, 'WECHAT', ?, ?, ?, ?, ?, ?, ?, ?)
                        """);
                PreparedStatement shipPs = conn.prepareStatement("""
                        INSERT INTO shipment (
                            id, version, owner_id, merchant_id, order_id, method, carrier, tracking_no,
                            state, fulfillment_mode, supplier_id, dispatch_id, created_at, updated_at)
                        VALUES (?, 0, ?, ?, ?, 'SHIP', '顺丰', ?, ?, 'SUPPLIER_DROPSHIP', ?, ?, ?, ?)
                        """);
                PreparedStatement dispPs = conn.prepareStatement("""
                        INSERT INTO fulfillment_dispatch (
                            id, version, merchant_id, order_id, supplier_id, scene,
                            receiver_enc, phone_enc, address_enc, state, created_at, updated_at)
                        VALUES (?, 0, ?, ?, ?, 'WHOLESALE', ?, ?, ?, ?, ?, ?)
                        """);
                PreparedStatement dispLinePs = conn.prepareStatement("""
                        INSERT INTO fulfillment_dispatch_line (
                            dispatch_id, line_id, listing_id, title, supplier_sku_code,
                            quantity, supplier_cost_cents, shipped_qty, refunded_qty)
                        VALUES (?, 'line_1', 'lst_001', '工业密封周转箱', ?, 10, 2100, 4, 0)
                        """)) {
            for (int idx = 1; idx <= 600; idx++) {
                String ordId = String.format(Locale.ROOT, "ord_%04d", idx);
                int mNum = ((idx - 1) % 20) + 1;
                String mid = String.format(Locale.ROOT, "m_%03d", mNum);
                String supId = String.format(Locale.ROOT, "sup_%03d", mNum);
                String buyerId = String.format(Locale.ROOT, "u_%03d", ((idx - 1) % 60) + 1);
                String state = idx <= 420 ? "ACTIVE" : (idx <= 520 ? "COMPLETED" : "CANCELLED");
                LocalDateTime createdAt = now.minusHours((idx % 240));
                Timestamp tsCreated = Timestamp.valueOf(createdAt);
                Timestamp tsExpires = Timestamp.valueOf(createdAt.plusHours(2));
                long goodsCents = 10_000L + (idx % 10) * 100L;
                long totalCents = goodsCents + 500L;
                String phone = ordId.equals(targetOrderId)
                        ? targetPhone
                        : String.format(Locale.ROOT, "1370000%04d", idx);
                String phoneBidx = ordId.equals(targetOrderId)
                        ? targetPhoneBidx
                        : crypto.blindIndex(BlindIndexScope.PHONE, phone);
                String receiver = "采购员_" + idx;
                String address = "嘉兴市南湖区工业园" + idx + "号";

                ordPs.setString(1, ordId);
                ordPs.setString(2, buyerId);
                ordPs.setString(3, mid);
                ordPs.setLong(4, goodsCents);
                ordPs.setLong(5, totalCents);
                ordPs.setString(6, crypto.encryptField("trade_order", ordId, "receiver_enc", receiver));
                ordPs.setString(7, crypto.encryptField("trade_order", ordId, "phone_enc", phone));
                ordPs.setString(8, phoneBidx);
                ordPs.setString(9, crypto.encryptField("trade_order", ordId, "address_enc", address));
                ordPs.setString(10, crypto.encryptField("trade_order", ordId, "payee_ref_enc", "PAYEE-" + mid));
                ordPs.setString(11, state);
                ordPs.setTimestamp(12, tsCreated);
                ordPs.setTimestamp(13, tsCreated);
                ordPs.setTimestamp(14, tsExpires);
                ordPs.setTimestamp(15, tsCreated);
                ordPs.addBatch();

                String payId = String.format(Locale.ROOT, "pay_%04d", idx);
                var payee = crypto.encryptWithBlindIndex(
                        "payment_order", payId, "payee_ref_enc", BlindIndexScope.PAYEE_REF, "PAYEE-" + mid);
                payPs.setString(1, payId);
                payPs.setString(2, buyerId);
                payPs.setString(3, mid);
                payPs.setString(4, ordId);
                payPs.setString(5, payee.ciphertext());
                payPs.setString(6, payee.blindIndex());
                payPs.setLong(7, totalCents);
                payPs.setLong(8, idx % 5 == 0 ? 500L : 0L);
                payPs.setString(9, idx <= 480 ? "SUCCEEDED" : "CLOSED");
                payPs.setTimestamp(10, tsCreated);
                payPs.setTimestamp(11, tsCreated);
                payPs.setTimestamp(12, tsCreated);
                payPs.addBatch();

                String dispId = String.format(Locale.ROOT, "disp_%04d", idx);
                String dispState = ((idx - 1) / 20) % 3 == 0 ? "SHIPPED" : "PARTIALLY_SHIPPED";
                dispPs.setString(1, dispId);
                dispPs.setString(2, mid);
                dispPs.setString(3, ordId);
                dispPs.setString(4, supId);
                dispPs.setString(5, crypto.encryptField("fulfillment_dispatch", dispId, "receiver_enc", receiver));
                dispPs.setString(6, crypto.encryptField("fulfillment_dispatch", dispId, "phone_enc", phone));
                dispPs.setString(7, crypto.encryptField("fulfillment_dispatch", dispId, "address_enc", address));
                dispPs.setString(8, dispState);
                dispPs.setTimestamp(9, tsCreated);
                dispPs.setTimestamp(10, tsCreated);
                dispPs.addBatch();

                dispLinePs.setString(1, dispId);
                dispLinePs.setString(2, "SUP-SKU-" + idx);
                dispLinePs.addBatch();

                String shipId = String.format(Locale.ROOT, "shp_%04d", idx);
                shipPs.setString(1, shipId);
                shipPs.setString(2, buyerId);
                shipPs.setString(3, mid);
                shipPs.setString(4, ordId);
                shipPs.setString(5, "SF" + String.format(Locale.ROOT, "%010d", idx));
                shipPs.setString(6, ((idx - 1) / 20) % 2 == 0 ? "SHIPPED" : "RECEIVED");
                shipPs.setString(7, supId);
                shipPs.setString(8, dispId);
                shipPs.setTimestamp(9, tsCreated);
                shipPs.setTimestamp(10, tsCreated);
                shipPs.addBatch();
            }
            ordPs.executeBatch();
            payPs.executeBatch();
            dispPs.executeBatch();
            dispLinePs.executeBatch();
            shipPs.executeBatch();
        }
    }

    private static void seedRevokedSessions(Connection conn, LocalDateTime now) throws SQLException {
        Timestamp tsNow = Timestamp.valueOf(now);
        Timestamp tsExpired = Timestamp.valueOf(now.minusDays(1));
        try (PreparedStatement ps = conn.prepareStatement("""
                INSERT INTO user_session (id, version, user_id, expires_at, revoked, created_at, updated_at)
                VALUES (?, 0, ?, ?, 1, ?, ?)
                """)) {
            for (int idx = 1; idx <= 60; idx++) {
                ps.setString(1, String.format(Locale.ROOT, "%064x", idx));
                ps.setString(2, String.format(Locale.ROOT, "u_%03d", idx));
                ps.setTimestamp(3, tsExpired);
                ps.setTimestamp(4, tsNow);
                ps.setTimestamp(5, tsNow);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void analyzeSeededTables(HikariDataSource dataSource) throws SQLException {
        String sql = "ANALYZE TABLE user_account, user_session, role_definition, role_binding, merchant, "
                + "pickup_point, supplier, supplier_member, trade_order, payment_order, shipment, "
                + "fulfillment_dispatch, fulfillment_dispatch_line";
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            stmt.execute(sql);
        }
    }

    private static void verifyMapperReadWriteCryptoAndOptimisticLock(
            SqlSessionFactory sessionFactory,
            HikariDataSource dataSource,
            FieldCryptoSupport crypto,
            SeedAnchor anchor) throws SQLException {
        try (SqlSession session = sessionFactory.openSession(true)) {
            FoundationProbeMapper mapper = session.getMapper(FoundationProbeMapper.class);

            List<MeRoleBindingRow> bindings = mapper.selectActiveRoleBindingsByUserId(anchor.userId());
            assertEquals(3, bindings.size());
            List<MeSupplierRow> suppliers = mapper.selectActiveSuppliersByUserId(anchor.userId());
            assertEquals(1, suppliers.size());
            assertEquals(anchor.supplierId(), suppliers.get(0).supplierId());

            List<TradeOrderSummaryRow> ordersPage = mapper.selectMerchantOrdersPage(
                    anchor.merchantId(), "ACTIVE", 10, 0);
            assertFalse(ordersPage.isEmpty());

            TradeOrderSummaryRow orderA = mapper.selectTradeOrderById(anchor.orderId());
            assertNotNull(orderA);
            assertEquals(anchor.phone(),
                    crypto.decryptField("trade_order", orderA.id(), "phone_enc", orderA.phoneEnc()));
            assertEquals("采购员_1",
                    crypto.decryptField("trade_order", orderA.id(), "receiver_enc", orderA.receiverEnc()));

            // 盲索引精确检索订单
            List<String> matchedOrderIds = mapper.selectTradeOrderIdsByPhoneBlindIndex(anchor.phoneBidx(), 10);
            assertEquals(List.of(anchor.orderId()), matchedOrderIds);

            // 真实 MySQL 跨行密文搬运攻击拦截：把 orderA 的 phone_enc 写入 orderB 行，再按 orderB 主键解密必须爆红
            try (Connection conn = dataSource.getConnection();
                    PreparedStatement ps = conn.prepareStatement("UPDATE trade_order SET phone_enc = ? WHERE id = ?")) {
                ps.setString(1, orderA.phoneEnc());
                ps.setString(2, anchor.otherOrderId());
                assertEquals(1, ps.executeUpdate());
            }
            TradeOrderSummaryRow forgedOrderB = mapper.selectTradeOrderById(anchor.otherOrderId());
            FieldCryptoException aadViolation = assertThrows(
                    FieldCryptoException.class,
                    () -> crypto.decryptField("trade_order", forgedOrderB.id(), "phone_enc", forgedOrderB.phoneEnc()));
            assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, aadViolation.errorCode());

            // 按 order_id 查支付与包裹、供应商包裹分页、自提点分页、7 日看板聚合、代发对账 JOIN
            List<PaymentOrderRow> payments = mapper.selectPaymentsByOrderId(anchor.orderId());
            assertEquals(1, payments.size());
            List<ShipmentSummaryRow> orderShipments = mapper.selectShipmentsByOrderId(anchor.orderId());
            assertEquals(1, orderShipments.size());
            List<ShipmentSummaryRow> supplierShipments = mapper.selectSupplierShipmentsPage(
                    anchor.supplierId(), "SHIPPED", 10, 0);
            assertFalse(supplierShipments.isEmpty());
            List<PickupPointRow> pickupPage = mapper.selectMerchantPickupPointsPage(anchor.merchantId(), "", 10);
            assertEquals(10, pickupPage.size());

            DashboardAmountSummaryRow merchantOrders7d = mapper.selectMerchantDashboard7dOrders(
                    anchor.merchantId(), "ACTIVE", anchor.sevenDaysAgo());
            assertTrue(merchantOrders7d.recordCount() > 0 && merchantOrders7d.totalAmountCents() > 0);
            DashboardAmountSummaryRow merchantPayments7d = mapper.selectMerchantDashboard7dPayments(
                    anchor.merchantId(), "SUCCEEDED", anchor.sevenDaysAgo());
            assertTrue(merchantPayments7d.recordCount() > 0 && merchantPayments7d.totalAmountCents() > 0);
            DashboardAmountSummaryRow platformPayments7d = mapper.selectPlatformDashboard7dPayments(
                    "SUCCEEDED", anchor.sevenDaysAgo());
            assertTrue(platformPayments7d.recordCount() > merchantPayments7d.recordCount());

            List<SupplierReconciliationRow> reconRows = mapper.selectSupplierReconciliation(
                    anchor.merchantId(), anchor.supplierId(), "PARTIALLY_SHIPPED", anchor.sevenDaysAgo(), 20);
            assertFalse(reconRows.isEmpty());
            assertEquals(2100L, reconRows.get(0).supplierCostCents());

            // 乐观锁 CAS 更新：正确 version 命中 1 行并升版；陈旧 version 并发冲突返回 0 行
            int firstUpdated = mapper.updateTradeOrderStateOptimistic(
                    anchor.orderId(), "COMPLETED", anchor.now().plusMinutes(1), 0L);
            assertEquals(1, firstUpdated);
            int staleConflict = mapper.updateTradeOrderStateOptimistic(
                    anchor.orderId(), "CLOSED", anchor.now().plusMinutes(2), 0L);
            assertEquals(0, staleConflict, "陈旧版本号并发更新必须返回 0 行");
            assertEquals(1L, mapper.selectTradeOrderById(anchor.orderId()).version());

            // 显式主键清理一条已吊销会话（保留会话 #2 供 EXPLAIN 命中）
            String disposableSessionId = String.format(Locale.ROOT, "%064x", 60);
            assertEquals(1, mapper.deleteRevokedSessionById(disposableSessionId));
        }
    }

    private static Map<String, Object> buildExplainSampleParameters(SeedAnchor anchor) {
        String prefix = FoundationProbeMapper.class.getName() + ".";
        var params = new LinkedHashMap<String, Object>();
        params.put(prefix + "selectActiveRoleBindingsByUserId", Map.of("userId", anchor.userId()));
        params.put(prefix + "selectActiveSuppliersByUserId", Map.of("userId", anchor.userId()));
        params.put(prefix + "selectMerchantOrdersPage",
                Map.of("merchantId", anchor.merchantId(), "state", "ACTIVE", "limit", 20, "offset", 0));
        params.put(prefix + "selectPaymentsByOrderId", Map.of("orderId", anchor.orderId()));
        params.put(prefix + "selectShipmentsByOrderId", Map.of("orderId", anchor.orderId()));
        params.put(prefix + "selectSupplierShipmentsPage",
                Map.of("supplierId", anchor.supplierId(), "state", "SHIPPED", "limit", 20, "offset", 0));
        params.put(prefix + "selectMerchantPickupPointsPage",
                Map.of("merchantId", anchor.merchantId(), "afterId", "", "limit", 20));
        params.put(prefix + "selectMerchantDashboard7dOrders",
                Map.of("merchantId", anchor.merchantId(), "state", "ACTIVE", "sincePaidAt", anchor.sevenDaysAgo()));
        params.put(prefix + "selectMerchantDashboard7dPayments",
                Map.of("merchantId", anchor.merchantId(), "state", "SUCCEEDED", "sincePaidAt", anchor.sevenDaysAgo()));
        params.put(prefix + "selectPlatformDashboard7dPayments",
                Map.of("state", "SUCCEEDED", "sincePaidAt", anchor.sevenDaysAgo()));
        params.put(prefix + "selectSupplierReconciliation",
                Map.of("merchantId", anchor.merchantId(), "supplierId", anchor.supplierId(),
                        "state", "PARTIALLY_SHIPPED", "sinceCreatedAt", anchor.sevenDaysAgo(), "limit", 20));
        params.put(prefix + "selectTradeOrderById", Map.of("id", anchor.orderId()));
        params.put(prefix + "selectTradeOrderIdsByPhoneBlindIndex",
                Map.of("phoneBidx", anchor.phoneBidx(), "limit", 10));
        params.put(prefix + "updateTradeOrderStateOptimistic",
                Map.of("id", anchor.orderId(), "nextState", "COMPLETED",
                        "updatedAt", anchor.now(), "expectedVersion", 1L));
        params.put(prefix + "deleteRevokedSessionById", Map.of("id", anchor.revokedSessionId()));
        return params;
    }

    private static void assertExpectedIndexHits(MyBatisExplainGate.ExplainReport report) {
        String prefix = FoundationProbeMapper.class.getName() + ".";
        var roleBindingPlans = report.requireStatement(prefix + "selectActiveRoleBindingsByUserId").tablePlans();
        assertEquals(2, roleBindingPlans.size());
        assertEquals("ix_role_binding_user_enabled_scope", roleBindingPlans.get(0).key());
        assertEquals("PRIMARY", roleBindingPlans.get(1).key());

        var supplierPlans = report.requireStatement(prefix + "selectActiveSuppliersByUserId").tablePlans();
        assertEquals(2, supplierPlans.size());
        assertEquals("ix_supplier_member_user", supplierPlans.get(0).key());
        assertEquals("PRIMARY", supplierPlans.get(1).key());

        assertEquals("ix_trade_order_merchant_state_created",
                report.requireStatement(prefix + "selectMerchantOrdersPage").tablePlans().get(0).key());
        assertEquals("ix_payment_order_order_id",
                report.requireStatement(prefix + "selectPaymentsByOrderId").tablePlans().get(0).key());
        assertEquals("ix_shipment_order_id",
                report.requireStatement(prefix + "selectShipmentsByOrderId").tablePlans().get(0).key());
        assertEquals("ix_shipment_supplier_state_updated",
                report.requireStatement(prefix + "selectSupplierShipmentsPage").tablePlans().get(0).key());
        assertEquals("ix_pickup_point_merchant_enabled",
                report.requireStatement(prefix + "selectMerchantPickupPointsPage").tablePlans().get(0).key());

        var merchantOrders7dPlan = report.requireStatement(prefix + "selectMerchantDashboard7dOrders").tablePlans()
                .get(0);
        assertEquals("ix_trade_order_merchant_state_paid", merchantOrders7dPlan.key());
        assertTrue(merchantOrders7dPlan.usingIndex(), "商家 7 日订单看板必须命中覆盖索引 (Using index)");

        var merchantPayments7dPlan = report.requireStatement(prefix + "selectMerchantDashboard7dPayments").tablePlans()
                .get(0);
        assertEquals("ix_payment_order_merchant_state_paid", merchantPayments7dPlan.key());
        assertTrue(merchantPayments7dPlan.usingIndex(), "商家 7 日支付看板必须命中覆盖索引 (Using index)");

        var platformPayments7dPlan = report.requireStatement(prefix + "selectPlatformDashboard7dPayments").tablePlans()
                .get(0);
        assertEquals("ix_payment_order_state_paid", platformPayments7dPlan.key());
        assertTrue(platformPayments7dPlan.usingIndex(), "平台 7 日支付看板必须命中覆盖索引 (Using index)");

        var reconPlans = report.requireStatement(prefix + "selectSupplierReconciliation").tablePlans();
        assertEquals(3, reconPlans.size());
        assertEquals("ix_dispatch_merchant_supplier_created", reconPlans.get(0).key());
        assertEquals("PRIMARY", reconPlans.get(1).key());
        assertEquals("PRIMARY", reconPlans.get(2).key());

        var phoneBidxPlan = report.requireStatement(prefix + "selectTradeOrderIdsByPhoneBlindIndex").tablePlans()
                .get(0);
        assertEquals("ix_trade_order_phone_bidx", phoneBidxPlan.key());
        assertTrue(phoneBidxPlan.usingIndex(), "手机号盲索引检索应命中覆盖索引");

        assertEquals("PRIMARY",
                report.requireStatement(prefix + "updateTradeOrderStateOptimistic").tablePlans().get(0).key());
        assertEquals("PRIMARY",
                report.requireStatement(prefix + "deleteRevokedSessionById").tablePlans().get(0).key());
    }

    private static void verifyDomainBoundaryPersistence(HikariDataSource dataSource, SeedAnchor anchor)
            throws SQLException {
        String maxKeyId = "k".repeat(64);
        FieldCipher maxKeyCipher = FieldCipher.fromKeyringSpec(maxKeyId + ":" + AES_KEY_2_HEX, maxKeyId);
        Timestamp tsNow = Timestamp.valueOf(anchor.now());

        try (Connection conn = dataSource.getConnection()) {
            verifyWechatShippingSyncStateAndCarrierWidths(conn, anchor, tsNow);
            verifyRedFlushPendingInvoiceDocumentNullAmount(conn, anchor, maxKeyCipher, tsNow);
            verifyMaxLengthChineseCiphertextsPersistLosslessly(conn, anchor, maxKeyCipher, tsNow);
        }
    }

    private static void verifyWechatShippingSyncStateAndCarrierWidths(
            Connection conn, SeedAnchor anchor, Timestamp tsNow) throws SQLException {
        String fallbackCarrier = "承".repeat(80);
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO wechat_shipping_sync (
                            id, version, buyer_user_id, merchant_id, order_id, shipment_id,
                            logistics_type, express_company, tracking_no, state,
                            next_attempt_at, updated_at
                        ) VALUES (?, 0, ?, ?, ?, 'shp_0001', 1, ?, 'SF100001', 'SKIPPED_NOT_CONFIGURED', ?, ?)
                        """)) {
            ps.setString(1, "wxship_shp_0001");
            ps.setString(2, anchor.userId());
            ps.setString(3, anchor.merchantId());
            ps.setString(4, anchor.orderId());
            ps.setString(5, fallbackCarrier);
            ps.setTimestamp(6, tsNow);
            ps.setTimestamp(7, tsNow);
            assertEquals(1, ps.executeUpdate());
        }
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT state, express_company FROM wechat_shipping_sync WHERE id = 'wxship_shp_0001'");
                ResultSet rs = ps.executeQuery()) {
            assertTrue(rs.next());
            assertEquals("SKIPPED_NOT_CONFIGURED", rs.getString(1));
            assertEquals(fallbackCarrier, rs.getString(2));
        }
        // 核验 WechatShippingSyncState 全部 6 个领域合法枚举值均可无截断落库
        try (PreparedStatement ps = conn.prepareStatement(
                "UPDATE wechat_shipping_sync SET state = ? WHERE id = 'wxship_shp_0001'")) {
            for (String state : List.of(
                    "PENDING",
                    "SYNCED",
                    "SKIPPED_NON_WECHAT",
                    "SKIPPED_NOT_CONFIGURED",
                    "FAILED",
                    "DEAD")) {
                ps.setString(1, state);
                assertEquals(1, ps.executeUpdate(), "微信发货同步状态应能无截断写入: " + state);
            }
        }
    }

    private static void verifyRedFlushPendingInvoiceDocumentNullAmount(
            Connection conn, SeedAnchor anchor, FieldCipher cipher, Timestamp tsNow) throws SQLException {
        String reqId = "inv_req_red_pending";
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO invoice_request (
                            id, version, owner_id, merchant_id, order_id, amount_cents,
                            invoice_type, buyer_kind, title_enc, state, created_at, updated_at
                        ) VALUES (?, 0, ?, ?, ?, 15000, 'NORMAL', 'ENTERPRISE', ?, 'RED_FLUSH_PENDING_VERIFICATION', ?, ?)
                        """)) {
            ps.setString(1, reqId);
            ps.setString(2, anchor.userId());
            ps.setString(3, anchor.merchantId());
            ps.setString(4, anchor.orderId());
            ps.setString(5, cipher.encrypt("invoice_request", reqId, "title_enc", "易".repeat(120)));
            ps.setTimestamp(6, tsNow);
            ps.setTimestamp(7, tsNow);
            assertEquals(1, ps.executeUpdate());
        }
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO invoice_document (
                            invoice_request_id, document_no, blue_invoice_no, amount_cents,
                            registered_by, registered_at, verified_by, verified_at
                        ) VALUES (?, 'RED-2026-0001', 'BLUE-2026-0001', NULL, 'fin_01', ?, NULL, NULL)
                        """)) {
            ps.setString(1, reqId);
            ps.setTimestamp(2, tsNow);
            assertEquals(1, ps.executeUpdate());
        }
        // verified_by 与 verified_at 必须同时为空或同时非空
        assertThrows(SQLException.class, () -> {
            try (PreparedStatement ps = conn.prepareStatement(
                    """
                            INSERT INTO invoice_document (
                                invoice_request_id, document_no, blue_invoice_no, amount_cents,
                                registered_by, registered_at, verified_by, verified_at
                            ) VALUES (?, 'RED-2026-BAD', 'BLUE-2026-0001', NULL, 'fin_01', ?, 'fin_02', NULL)
                            """)) {
                ps.setString(1, reqId);
                ps.setTimestamp(2, tsNow);
                ps.executeUpdate();
            }
        });
        // 票面金额非空时仍必须严格 > 0
        assertThrows(SQLException.class, () -> {
            try (PreparedStatement ps = conn.prepareStatement(
                    """
                            INSERT INTO invoice_document (
                                invoice_request_id, document_no, blue_invoice_no, amount_cents,
                                registered_by, registered_at, verified_by, verified_at
                            ) VALUES (?, 'RED-2026-ZERO', 'BLUE-2026-0001', 0, 'fin_01', ?, 'fin_02', ?)
                            """)) {
                ps.setString(1, reqId);
                ps.setTimestamp(2, tsNow);
                ps.setTimestamp(3, tsNow);
                ps.executeUpdate();
            }
        });
    }

    private static void verifyMaxLengthChineseCiphertextsPersistLosslessly(
            Connection conn, SeedAnchor anchor, FieldCipher cipher, Timestamp tsNow) throws SQLException {
        String max500 = "浙".repeat(500);
        String max1000 = "议".repeat(1000);
        String max120 = "企".repeat(120);
        String max200 = "址".repeat(200);
        String max80 = "联".repeat(80);
        String max40 = "电".repeat(40);
        String max160 = "收".repeat(160);

        try (PreparedStatement ps = conn.prepareStatement(
                """
                        UPDATE trade_order
                        SET receiver_enc = ?, phone_enc = ?, address_enc = ?, payee_ref_enc = ?
                        WHERE id = ?
                        """)) {
            ps.setString(1, cipher.encrypt("trade_order", anchor.otherOrderId(), "receiver_enc", max80));
            ps.setString(2, cipher.encrypt("trade_order", anchor.otherOrderId(), "phone_enc", max40));
            ps.setString(3, cipher.encrypt("trade_order", anchor.otherOrderId(), "address_enc", max500));
            ps.setString(4, cipher.encrypt("trade_order", anchor.otherOrderId(), "payee_ref_enc", max160));
            ps.setString(5, anchor.otherOrderId());
            assertEquals(1, ps.executeUpdate());
        }
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT address_enc FROM trade_order WHERE id = ?")) {
            ps.setString(1, anchor.otherOrderId());
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                assertEquals(max500,
                        cipher.decrypt("trade_order", anchor.otherOrderId(), "address_enc", rs.getString(1)));
            }
        }

        try (PreparedStatement ps = conn.prepareStatement(
                "UPDATE supplier SET contact_name_enc = ?, contact_phone_enc = ?, note_enc = ? WHERE id = ?")) {
            ps.setString(1, cipher.encrypt("supplier", anchor.supplierId(), "contact_name_enc", max80));
            ps.setString(2, cipher.encrypt("supplier", anchor.supplierId(), "contact_phone_enc", max40));
            ps.setString(3, cipher.encrypt("supplier", anchor.supplierId(), "note_enc", max500));
            ps.setString(4, anchor.supplierId());
            assertEquals(1, ps.executeUpdate());
        }

        String profileId = "inv_prof_max";
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO invoice_profile (
                            id, version, owner_id, invoice_type, buyer_kind,
                            title_enc, bank_name_enc, register_address_enc, register_phone_enc, updated_at
                        ) VALUES (?, 0, ?, 'SPECIAL', 'ENTERPRISE', ?, ?, ?, ?, ?)
                        """)) {
            ps.setString(1, profileId);
            ps.setString(2, anchor.userId());
            ps.setString(3, cipher.encrypt("invoice_profile", profileId, "title_enc", max120));
            ps.setString(4, cipher.encrypt("invoice_profile", profileId, "bank_name_enc", max120));
            ps.setString(5, cipher.encrypt("invoice_profile", profileId, "register_address_enc", max200));
            ps.setString(6, cipher.encrypt("invoice_profile", profileId, "register_phone_enc", max40));
            ps.setTimestamp(7, tsNow);
            assertEquals(1, ps.executeUpdate());
        }

        String lotId = "lot_boundary_1";
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO clearance_lot (
                            id, version, merchant_id, title, category_code, sale_mode, unit_or_lot_price_cents,
                            disclosure_condition, disclosure_defects, disclosure_public_location,
                            disclosure_handover_terms, disclosure_after_sales_terms,
                            disclosure_policy_version, disclosure_ownership_declaration, expires_at
                        ) VALUES (?, 0, ?, '测试清仓', 'CAT_1', 'PIECE', 1000, 'NEW', '无瑕疵', '杭州', '现场交接', '三包', 'v1', '合法自有', ?)
                        """)) {
            ps.setString(1, lotId);
            ps.setString(2, anchor.merchantId());
            ps.setTimestamp(3, Timestamp.valueOf(anchor.now().plusDays(7)));
            assertEquals(1, ps.executeUpdate());
        }

        String quoteId = "qt_boundary_1";
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO quotation (
                            id, version, owner_id, merchant_id, lot_id, lot_version, sale_mode,
                            quantity, goods_total_cents, message_enc, state
                        ) VALUES (?, 0, ?, ?, ?, 0, 'PIECE', 5, 5000, ?, 'REQUESTED')
                        """)) {
            ps.setString(1, quoteId);
            ps.setString(2, anchor.userId());
            ps.setString(3, anchor.merchantId());
            ps.setString(4, lotId);
            ps.setString(5, cipher.encrypt("quotation", quoteId, "message_enc", max1000));
            assertEquals(1, ps.executeUpdate());
        }
        try (PreparedStatement ps = conn.prepareStatement("SELECT message_enc FROM quotation WHERE id = ?")) {
            ps.setString(1, quoteId);
            try (ResultSet rs = ps.executeQuery()) {
                assertTrue(rs.next());
                assertEquals(max1000, cipher.decrypt("quotation", quoteId, "message_enc", rs.getString(1)));
            }
        }

        String aptId = "apt_boundary_1";
        try (PreparedStatement ps = conn.prepareStatement(
                """
                        INSERT INTO appointment (
                            id, version, owner_id, merchant_id, lot_id, requested_at, message_enc, state, reply_enc
                        ) VALUES (?, 0, ?, ?, ?, ?, ?, 'ACCEPTED', ?)
                        """)) {
            ps.setString(1, aptId);
            ps.setString(2, anchor.userId());
            ps.setString(3, anchor.merchantId());
            ps.setString(4, lotId);
            ps.setTimestamp(5, tsNow);
            ps.setString(6, cipher.encrypt("appointment", aptId, "message_enc", max1000));
            ps.setString(7, cipher.encrypt("appointment", aptId, "reply_enc", max1000));
            assertEquals(1, ps.executeUpdate());
        }
    }

    private static void verifyExplainGateCatchesBrokenSqlAndFullTableScan(
            HikariDataSource dataSource, SeedAnchor anchor) {
        SqlSessionFactory brokenFactory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                dataSource, List.of(BrokenProbeMapper.class));
        String prefix = BrokenProbeMapper.class.getName() + ".";
        Map<String, Object> badParams = new LinkedHashMap<>();
        badParams.put(prefix + "selectUnknownColumn", Map.of("id", anchor.orderId()));
        badParams.put(prefix + "selectFullScanWithoutIndex", Map.of("sellerType", "SELF_OPERATED"));
        badParams.put(prefix + "selectOrderWithUnindexedExistsSubquery",
                Map.of("merchantId", anchor.merchantId(), "state", "ACTIVE"));
        badParams.put(prefix + "selectOrderWithUnindexedNotExistsSubquery",
                Map.of("merchantId", anchor.merchantId(), "state", "ACTIVE"));
        badParams.put(prefix + "selectOrderWithDerivedTableFullScan",
                Map.of("merchantId", anchor.merchantId()));
        badParams.put(prefix + "selectFullIndexScanOnPhoneBlindIndex", Map.of());

        MyBatisGuardException ex = assertThrows(
                MyBatisGuardException.class,
                () -> MyBatisExplainGate.verifyAll(brokenFactory, dataSource, badParams));
        assertTrue(ex.violations().stream().anyMatch(msg -> msg.contains("selectUnknownColumn")), ex.getMessage());
        assertTrue(ex.violations().stream().anyMatch(
                msg -> msg.contains("selectFullScanWithoutIndex") && msg.contains("access_type=ALL")),
                ex.getMessage());
        assertTrue(ex.violations().stream().anyMatch(
                msg -> msg.contains("selectOrderWithUnindexedExistsSubquery") && msg.contains("access_type=ALL")),
                ex.getMessage());
        assertTrue(ex.violations().stream().anyMatch(
                msg -> msg.contains("selectOrderWithUnindexedNotExistsSubquery") && msg.contains("access_type=ALL")),
                ex.getMessage());
        assertTrue(ex.violations().stream().anyMatch(
                msg -> msg.contains("selectOrderWithDerivedTableFullScan") && msg.contains("access_type=ALL")),
                ex.getMessage());
        assertTrue(ex.violations().stream().anyMatch(
                msg -> msg.contains("selectFullIndexScanOnPhoneBlindIndex") && msg.contains("access_type=index")),
                ex.getMessage());
    }

    /** 仅供负向测试使用：包含拼错列名、主查询、全索引扫描及子查询/派生表全表扫描的反例 Mapper。 */
    public interface BrokenProbeMapper {
        @Select("SELECT id, non_existent_column FROM trade_order WHERE id = #{id}")
        String selectUnknownColumn(@Param("id") String id);

        @Select("SELECT id FROM trade_order WHERE seller_type = #{sellerType}")
        List<String> selectFullScanWithoutIndex(@Param("sellerType") String sellerType);

        @Select("""
                SELECT id FROM trade_order
                WHERE merchant_id = #{merchantId}
                  AND state = #{state}
                  AND EXISTS (SELECT 1 FROM merchant m2 WHERE m2.seller_type = trade_order.seller_type AND m2.reason = '')
                LIMIT 10
                """)
        List<String> selectOrderWithUnindexedExistsSubquery(
                @Param("merchantId") String merchantId, @Param("state") String state);

        @Select("""
                SELECT id FROM trade_order
                WHERE merchant_id = #{merchantId}
                  AND state = #{state}
                  AND NOT EXISTS (SELECT 1 FROM merchant m2 WHERE m2.seller_type = trade_order.seller_type AND m2.reason = 'x')
                LIMIT 10
                """)
        List<String> selectOrderWithUnindexedNotExistsSubquery(
                @Param("merchantId") String merchantId, @Param("state") String state);

        @Select("""
                SELECT d.id
                FROM (SELECT id FROM merchant WHERE reason = '' LIMIT 100) d
                WHERE d.id = #{merchantId}
                """)
        List<String> selectOrderWithDerivedTableFullScan(@Param("merchantId") String merchantId);

        @Select("SELECT phone_bidx FROM trade_order")
        List<String> selectFullIndexScanOnPhoneBlindIndex();
    }

    private record SeedAnchor(
            String userId,
            String merchantId,
            String supplierId,
            String orderId,
            String otherOrderId,
            String phone,
            String phoneBidx,
            String revokedSessionId,
            LocalDateTime sevenDaysAgo,
            LocalDateTime now) {}

    private record MysqlTarget(String adminJdbcUrl, String prefixUrl, String querySuffix, String user,
            String password) {}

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
        config.setMaximumPoolSize(4);
        config.setMinimumIdle(1);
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
}
