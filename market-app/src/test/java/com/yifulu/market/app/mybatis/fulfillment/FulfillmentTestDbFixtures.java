package com.yifulu.market.app.mybatis.fulfillment;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;

/**
 * 履约、售后与发票真实 MySQL 8.0 集成测试夹具。
 *
 * <p>严格约定：手写 JDBC 时间列一律使用 {@code ps.setObject(idx, localDateTime)} 写入 UTC 毫秒时间，
 * 严禁使用 {@code Timestamp.valueOf}；所有临时测试库限定 {@code yifulu_phase2_fulfillment_*_test} 前后缀。
 */
public final class FulfillmentTestDbFixtures {
    public static final String TEMP_DB_PREFIX = "yifulu_phase2_fulfillment_";
    public static final Instant BASE_TIME = Instant.parse("2026-12-07T08:00:00.123Z");
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");

    private FulfillmentTestDbFixtures() {
    }

    /** 解析本机 MySQL 连接参数（密码仅从环境变量读取）。 */
    public static MysqlTarget resolveMysqlTarget() {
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

    /** 构建支持 8 线程并发压测的 HikariCP 连接池。 */
    public static HikariDataSource createPool(String jdbcUrl, String user, String password) {
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(14);
        config.setMinimumIdle(2);
        return new HikariDataSource(config);
    }

    /** 重建专属临时测试库。 */
    public static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("拒绝操作非专属临时测试库: " + dbName);
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            stmt.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    /** 静默清理专属临时测试库，确保零残留。 */
    public static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            return;
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (SQLException ignored) {
        }
    }

    /** 预置外键依赖的 user_account / merchant / supplier / trade_order 基础数据。 */
    public static void seedBaseEntities(
            DataSource dataSource,
            FieldCryptoSupport crypto,
            int userCount,
            int merchantCount,
            int suppliersPerMerchant,
            int orderCount)
            throws SQLException {
        seedUsers(dataSource, crypto, userCount);
        seedMerchants(dataSource, crypto, merchantCount);
        seedSuppliers(dataSource, crypto, merchantCount, suppliersPerMerchant);
        seedTradeOrders(dataSource, crypto, userCount, merchantCount, orderCount);
    }

    /** 为指定订单 ID 追加一条 trade_order 记录（用于并发或定向场景）。 */
    public static void seedSingleOrder(
            DataSource dataSource,
            FieldCryptoSupport crypto,
            String orderId,
            String ownerId,
            String merchantId)
            throws SQLException {
        LocalDateTime nowUtc = LocalDateTime.ofInstant(BASE_TIME, ZoneOffset.UTC);
        LocalDateTime expUtc = LocalDateTime.ofInstant(BASE_TIME.plusSeconds(3600), ZoneOffset.UTC);
        String phone = "13800009999";
        var phoneEnc = crypto.encryptWithBlindIndex("trade_order", orderId, "phone_enc", BlindIndexScope.PHONE, phone);
        try (Connection conn = dataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO trade_order (
                            id, version, owner_id, merchant_id, scene, seller_type, source_quote_id,
                            goods_cents, freight_cents, total_cents, freight_held_cents, freight_paid_cents,
                            delivery_method, receiver_enc, phone_enc, phone_bidx, address_enc,
                            payee_ref_enc, state, payment_state, paid_at, created_at, expires_at, updated_at
                        ) VALUES (
                            ?, 0, ?, ?, 'WHOLESALE', 'SELF_OPERATED', NULL,
                            10000, 500, 10500, 0, 0,
                            'SHIP', ?, ?, ?, ?, ?, 'ACTIVE', 'PAID', ?, ?, ?, ?
                        )
                        """)) {
            ps.setString(1, orderId);
            ps.setString(2, ownerId);
            ps.setString(3, merchantId);
            ps.setString(4, crypto.encryptField("trade_order", orderId, "receiver_enc", "收货人"));
            ps.setString(5, phoneEnc.ciphertext());
            ps.setString(6, phoneEnc.blindIndex());
            ps.setString(7, crypto.encryptField("trade_order", orderId, "address_enc", "浙江省义乌市国际商贸城一区"));
            ps.setString(8, crypto.encryptField("trade_order", orderId, "payee_ref_enc", "PAYEE-" + merchantId));
            ps.setObject(9, nowUtc);
            ps.setObject(10, nowUtc);
            ps.setObject(11, expUtc);
            ps.setObject(12, nowUtc);
            assertEquals(1, ps.executeUpdate());
        }
    }

    /** 刷新本切片全部 12 张关系表的统计信息供 EXPLAIN 门禁使用。 */
    public static void analyzeFulfillmentDomainTables(DataSource dataSource) throws SQLException {
        List<String> tables = List.of(
                "fulfillment_dispatch",
                "fulfillment_dispatch_line",
                "shipment",
                "shipment_line",
                "wechat_shipping_sync",
                "after_sales_case",
                "after_sales_line",
                "after_sales_evidence",
                "after_sales_timeline",
                "invoice_profile",
                "invoice_request",
                "invoice_document");
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            for (String table : tables) {
                stmt.execute("ANALYZE TABLE " + table);
            }
        }
    }

    /** 读取指定表/主键值上的原始字符串列，用于校验密文落盘与非明文存储。 */
    public static String readRawStringColumn(
            DataSource dataSource, String table, String pkColumn, String pkValue, String targetColumn)
            throws SQLException {
        String sql = "SELECT " + targetColumn + " FROM " + table + " WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, pkValue);
            try (var rs = ps.executeQuery()) {
                assertTrue(rs.next(), "未找到预期记录: " + table + "." + pkValue);
                return rs.getString(1);
            }
        }
    }

    /** 直接改写数据库原始密文列，用于验证跨行/跨列 AAD 搬运拒绝。 */
    public static void updateRawStringColumn(
            DataSource dataSource, String table, String pkColumn, String pkValue, String targetColumn, String value)
            throws SQLException {
        String sql = "UPDATE " + table + " SET " + targetColumn + " = ? WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, value);
            ps.setString(2, pkValue);
            assertEquals(1, ps.executeUpdate());
        }
    }

    /** 读取数据库内单条数值列（如 invoice_document.amount_cents 可空校验）。 */
    public static Object readRawObjectColumn(
            DataSource dataSource, String table, String keyCol, String keyVal, String targetColumn)
            throws SQLException {
        String sql = "SELECT " + targetColumn + " FROM " + table + " WHERE " + keyCol + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, keyVal);
            try (var rs = ps.executeQuery()) {
                assertTrue(rs.next(), "未找到预期记录: " + table + "." + keyVal);
                return rs.getObject(1);
            }
        }
    }

    /** 生成指定字符长度的中文满长测试文本。 */
    public static String repeatChinese(String unit, int targetChars) {
        var builder = new StringBuilder(targetChars);
        while (builder.length() < targetChars) {
            builder.append(unit);
        }
        return builder.substring(0, targetChars);
    }

    /** 生成确定性 64 位小写十六进制 SHA-256 字符串。 */
    public static String fakeSha256(String tag) {
        String hex = Integer.toHexString(tag.hashCode());
        var builder = new StringBuilder(64);
        while (builder.length() < 64) {
            builder.append(hex);
            builder.append("a1b2c3d4");
        }
        return builder.substring(0, 64).toLowerCase(Locale.ROOT);
    }

    private static void seedUsers(DataSource dataSource, FieldCryptoSupport crypto, int count) throws SQLException {
        LocalDateTime nowUtc = LocalDateTime.ofInstant(BASE_TIME, ZoneOffset.UTC);
        try (Connection conn = dataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement(
                        """
                                INSERT INTO user_account (id, version, login_enc, login_bidx, password_hash, enabled, created_at, updated_at)
                                VALUES (?, 0, ?, ?, 'pbkdf2-sha256$210000$salt$hash', 1, ?, ?)
                                """)) {
            for (int idx = 1; idx <= count; idx++) {
                String uid = String.format(Locale.ROOT, "u_%03d", idx);
                var enc = crypto.encryptWithBlindIndex(
                        "user_account", uid, "login_enc", BlindIndexScope.LOGIN, "ful_user_" + idx + "@yifulu.cn");
                ps.setString(1, uid);
                ps.setString(2, enc.ciphertext());
                ps.setString(3, enc.blindIndex());
                ps.setObject(4, nowUtc);
                ps.setObject(5, nowUtc);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void seedMerchants(DataSource dataSource, FieldCryptoSupport crypto, int count) throws SQLException {
        LocalDateTime nowUtc = LocalDateTime.ofInstant(BASE_TIME, ZoneOffset.UTC);
        try (Connection conn = dataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO merchant (
                            id, version, owner_id, legal_name_enc, qualification_ref_enc, state,
                            reason, payee_ref_enc, payee_ref_bidx, seller_type, created_at, updated_at
                        ) VALUES (?, 0, ?, ?, ?, 'ACTIVE', '', ?, ?, 'SELF_OPERATED', ?, ?)
                        """)) {
            for (int idx = 1; idx <= count; idx++) {
                String mid = String.format(Locale.ROOT, "mer_%03d", idx);
                String uid = String.format(Locale.ROOT, "u_%03d", idx);
                var payee = crypto.encryptWithBlindIndex(
                        "merchant", mid, "payee_ref_enc", BlindIndexScope.PAYEE_REF, "PAYEE-" + mid);
                ps.setString(1, mid);
                ps.setString(2, uid);
                ps.setString(3, crypto.encryptField("merchant", mid, "legal_name_enc", "易富路自营商家" + idx));
                ps.setString(4, crypto.encryptField("merchant", mid, "qualification_ref_enc", "LIC-" + mid));
                ps.setString(5, payee.ciphertext());
                ps.setString(6, payee.blindIndex());
                ps.setObject(7, nowUtc);
                ps.setObject(8, nowUtc);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void seedSuppliers(
            DataSource dataSource, FieldCryptoSupport crypto, int merchantCount, int suppliersPerMerchant)
            throws SQLException {
        LocalDateTime nowUtc = LocalDateTime.ofInstant(BASE_TIME, ZoneOffset.UTC);
        try (Connection conn = dataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO supplier (
                            id, version, merchant_id, name, contact_name_enc, contact_phone_enc,
                            state, api_key_hash_enc, api_key_hash_bidx, api_key_prefix, note_enc, created_at, updated_at
                        ) VALUES (?, 0, ?, ?, ?, ?, 'ACTIVE', NULL, NULL, '', NULL, ?, ?)
                        """)) {
            for (int m = 1; m <= merchantCount; m++) {
                String mid = String.format(Locale.ROOT, "mer_%03d", m);
                for (int s = 1; s <= suppliersPerMerchant; s++) {
                    String sid = String.format(Locale.ROOT, "sup_m%02d_%02d", m, s);
                    ps.setString(1, sid);
                    ps.setString(2, mid);
                    ps.setString(3, "代发供应商-" + sid);
                    ps.setString(4, crypto.encryptField("supplier", sid, "contact_name_enc", "联系人" + s));
                    ps.setString(5, crypto.encryptField("supplier", sid, "contact_phone_enc", "1390000" + m + s));
                    ps.setObject(6, nowUtc);
                    ps.setObject(7, nowUtc);
                    ps.addBatch();
                }
            }
            ps.executeBatch();
        }
    }

    private static void seedTradeOrders(
            DataSource dataSource, FieldCryptoSupport crypto, int userCount, int merchantCount, int orderCount)
            throws SQLException {
        LocalDateTime nowUtc = LocalDateTime.ofInstant(BASE_TIME, ZoneOffset.UTC);
        LocalDateTime expUtc = LocalDateTime.ofInstant(BASE_TIME.plusSeconds(7200), ZoneOffset.UTC);
        try (Connection conn = dataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO trade_order (
                            id, version, owner_id, merchant_id, scene, seller_type, source_quote_id,
                            goods_cents, freight_cents, total_cents, freight_held_cents, freight_paid_cents,
                            delivery_method, receiver_enc, phone_enc, phone_bidx, address_enc,
                            payee_ref_enc, state, payment_state, paid_at, created_at, expires_at, updated_at
                        ) VALUES (
                            ?, 0, ?, ?, 'WHOLESALE', 'SELF_OPERATED', NULL,
                            10000, 500, 10500, 0, 0,
                            'SHIP', ?, ?, ?, ?, ?, 'ACTIVE', 'PAID', ?, ?, ?, ?
                        )
                        """)) {
            for (int idx = 1; idx <= orderCount; idx++) {
                String oid = String.format(Locale.ROOT, "ord_%04d", idx);
                String uid = String.format(Locale.ROOT, "u_%03d", ((idx - 1) % userCount) + 1);
                String mid = String.format(Locale.ROOT, "mer_%03d", ((idx - 1) % merchantCount) + 1);
                var phoneEnc = crypto.encryptWithBlindIndex(
                        "trade_order", oid, "phone_enc", BlindIndexScope.PHONE,
                        String.format(Locale.ROOT, "1380000%04d", idx));
                ps.setString(1, oid);
                ps.setString(2, uid);
                ps.setString(3, mid);
                ps.setString(4, crypto.encryptField("trade_order", oid, "receiver_enc", "买家" + idx));
                ps.setString(5, phoneEnc.ciphertext());
                ps.setString(6, phoneEnc.blindIndex());
                ps.setString(7, crypto.encryptField("trade_order", oid, "address_enc", "义乌国际商贸城" + idx + "号"));
                ps.setString(8, crypto.encryptField("trade_order", oid, "payee_ref_enc", "PAYEE-" + mid));
                ps.setObject(9, nowUtc);
                ps.setObject(10, nowUtc.plusSeconds(idx));
                ps.setObject(11, expUtc);
                ps.setObject(12, nowUtc.plusSeconds(idx));
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    /** 本机 MySQL 目标连接信息。 */
    public record MysqlTarget(
            String adminJdbcUrl, String prefixUrl, String querySuffix, String user, String password) {}
}
