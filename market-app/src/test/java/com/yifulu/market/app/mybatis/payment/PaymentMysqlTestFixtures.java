package com.yifulu.market.app.mybatis.payment;

import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.PaymentVoucherState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.io.PrintWriter;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.sql.Statement;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Logger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;

/**
 * 资金域真实 MySQL 8.0 集成测试专属夹具：临时库生命周期管理、高基数种子灌入、原始列读写与 SQL 计数器。
 *
 * <p>严格规范：所有手写 JDBC {@code DATETIME(3)} 参数统一使用 JDBC 4.2 {@code ps.setObject(idx, localDateTime)}，
 * 严禁使用 {@code Timestamp.valueOf}。
 */
public final class PaymentMysqlTestFixtures {
    public static final String TEMP_DB_PREFIX = "yifulu_phase2_payment_";
    public static final Instant BASE_TIME = Instant.parse("2026-12-06T08:30:15.123Z");

    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");
    private static final String AES_KEY_1_HEX = "303132333435363738393a3b3c3d3e3f101112131415161718191a1b1c1d1e1f";
    private static final String AES_KEY_2_HEX = "f0e1d2c3b4a5968778695a4b3c2d1e0f1f2e3d4c5b6a798897a6b5c4d3e2f100";
    private static final String HMAC_KEY_HEX = "66bb66bb66bb66bb66bb66bb66bb66bbffeeddccbbaa99887766554433221100";

    private PaymentMysqlTestFixtures() {
    }

    /** 本机 MySQL 目标连接元数据。 */
    public record MysqlTarget(
            String adminJdbcUrl, String prefixUrl, String querySuffix, String user, String password) {}

    /** 高基数 7 日看板期望值。 */
    public record WindowExpectation(
            long merchantPaidCount,
            long merchantPaidCents,
            long merchantRefundedCents,
            long platformPaidCount,
            long platformPaidCents,
            long platformRefundedCents,
            long merchantRefundCount,
            long merchantRefundAmountCents,
            long platformRefundCount,
            long platformRefundAmountCents) {}

    public static FieldCryptoSupport createCryptoSupport() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec(
                "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        return new FieldCryptoSupport(cipher, hasher);
    }

    public static MysqlTarget resolveMysqlTarget() {
        String rawUrl = System.getenv("MYSQL_TEST_URL");
        if (rawUrl == null || rawUrl.isBlank()) {
            rawUrl = "jdbc:mysql://127.0.0.1:3306/?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC";
        }
        Matcher matcher = JDBC_BASE_PATTERN.matcher(rawUrl);
        if (!matcher.matches()) {
            throw new IllegalArgumentException("非法 MySQL JDBC URL: " + rawUrl);
        }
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

    public static HikariDataSource createPool(String jdbcUrl, String user, String password) {
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(16);
        config.setMinimumIdle(2);
        return new HikariDataSource(config);
    }

    public static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("拒绝操作非专属临时测试库: " + dbName);
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            stmt.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    public static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            return;
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (SQLException ignored) {
        }
    }

    public static LocalDateTime utc(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    public static String repeatChinese(String unit, int targetChars) {
        var builder = new StringBuilder(targetChars);
        while (builder.length() < targetChars) {
            builder.append(unit);
        }
        return builder.substring(0, targetChars);
    }

    /** 预置外键依赖基座数据：用户、商家与交易订单（严格使用 JDBC 4.2 LocalDateTime）。 */
    public static void seedBaseReferences(
            DataSource dataSource,
            FieldCryptoSupport crypto,
            int userCount,
            int merchantCount,
            int orderCount)
            throws SQLException {
        LocalDateTime baseUtc = utc(BASE_TIME);
        seedUsers(dataSource, crypto, userCount, baseUtc);
        seedMerchants(dataSource, crypto, merchantCount, baseUtc);
        seedTradeOrders(dataSource, crypto, userCount, merchantCount, orderCount, baseUtc);
    }

    /** 灌入高基数多商家支付单、水单、退款单与唯一占位，用于覆盖索引 7 日看板验证与 EXPLAIN 门禁。 */
    public static WindowExpectation seedHighCardinalityForDashboardAndExplain(
            DataSource dataSource,
            FieldCryptoSupport crypto,
            Instant windowFromInclusive,
            Instant windowToExclusive)
            throws SQLException {
        long merchantPaidCount = 0L;
        long merchantPaidCents = 0L;
        long merchantRefundedCents = 0L;
        long platformPaidCount = 0L;
        long platformPaidCents = 0L;
        long platformRefundedCents = 0L;
        long merchantRefundCount = 0L;
        long merchantRefundAmountCents = 0L;
        long platformRefundCount = 0L;
        long platformRefundAmountCents = 0L;

        String insertPaySql = """
                INSERT INTO payment_order (
                    id, version, owner_id, merchant_id, order_id, channel,
                    payee_ref_enc, payee_ref_bidx, amount_cents, refunded_cents, state,
                    provider_trade_no, provider_claim_bidx, wx_out_trade_no,
                    paid_at, created_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """;
        String insertVoucherSql = """
                INSERT INTO payment_voucher (
                    id, version, owner_id, merchant_id, payment_id,
                    payer_note_enc, state, reviewed_by, bank_reference_enc, bank_reference_bidx,
                    submitted_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """;
        String insertEvidenceSql = """
                INSERT INTO payment_voucher_evidence (voucher_id, seq_no, evidence_id)
                VALUES (?, ?, ?)
                """;
        String insertRefundSql = """
                INSERT INTO refund_order (
                    id, version, owner_id, merchant_id, order_id, payment_id, after_sales_id,
                    amount_cents, state, provider_refund_no, provider_claim_bidx, wx_out_refund_no,
                    confirmed_at, requested_by, authorized_by, authorized_at, provider_refunded_at,
                    settlement_channel, provider_status, created_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """;
        String insertClaimSql = """
                INSERT INTO unique_claim (claim_namespace, claim_key, owner_id, created_at)
                VALUES (?, ?, ?, ?)
                """;

        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            try (PreparedStatement payPs = conn.prepareStatement(insertPaySql);
                    PreparedStatement vchPs = conn.prepareStatement(insertVoucherSql);
                    PreparedStatement evPs = conn.prepareStatement(insertEvidenceSql);
                    PreparedStatement refPs = conn.prepareStatement(insertRefundSql);
                    PreparedStatement clmPs = conn.prepareStatement(insertClaimSql)) {
                PaymentOrderState[] payStates = PaymentOrderState.values();
                PaymentVoucherState[] vchStates = PaymentVoucherState.values();
                RefundOrderState[] refStates = RefundOrderState.values();

                for (int idx = 1; idx <= 240; idx++) {
                    String merchantId = String.format("mch_pay_%02d", ((idx - 1) % 6) + 1);
                    String ownerId = String.format("usr_pay_%02d", ((idx - 1) % 6) + 1);
                    String orderId = String.format("ord_hc_%04d", idx);
                    String payId = String.format("pay_hc_%04d", idx);
                    PaymentOrderState state = payStates[(idx + (idx / 6)) % payStates.length];
                    PaymentChannel channel = (idx % 2 == 0) ? PaymentChannel.WECHAT : PaymentChannel.BANK;
                    String payeeRef = "PAYEE_" + merchantId.toUpperCase(Locale.ROOT);
                    var payeeEnc = crypto.encryptWithBlindIndex(
                            "payment_order", payId, "payee_ref_enc", BlindIndexScope.PAYEE_REF, payeeRef);
                    long amountCents = 10_000L + (idx * 100L);
                    boolean inWindow = (idx % 3 != 0);
                    Instant createdAt = inWindow
                            ? windowFromInclusive.plus(idx * 20L, ChronoUnit.MINUTES)
                            : windowFromInclusive.minus(10L + (idx % 20), ChronoUnit.DAYS);
                    Instant paidAt = state.isPaid() ? createdAt.plus(5, ChronoUnit.MINUTES) : null;
                    long refundedCents = state.isPaid() ? ((idx % 4) * 500L) : 0L;
                    String tradeNo = state.isPaid() ? "HC_TX_" + payId : null;
                    String claimBidx = tradeNo == null
                            ? null
                            : crypto.blindIndex(
                                    BlindIndexScope.PROVIDER_CLAIM,
                                    channel.name() + ":" + BlindIndexScope.PAYEE_REF.normalize(payeeRef)
                                            + ":" + tradeNo);
                    String wxOutNo = channel.isWechat() ? "wx_out_" + payId : null;

                    payPs.setString(1, payId);
                    payPs.setString(2, ownerId);
                    payPs.setString(3, merchantId);
                    payPs.setString(4, orderId);
                    payPs.setString(5, channel.name());
                    payPs.setString(6, payeeEnc.ciphertext());
                    payPs.setString(7, payeeEnc.blindIndex());
                    payPs.setLong(8, amountCents);
                    payPs.setLong(9, refundedCents);
                    payPs.setString(10, state.name());
                    payPs.setString(11, tradeNo);
                    payPs.setString(12, claimBidx);
                    payPs.setString(13, wxOutNo);
                    payPs.setObject(14, paidAt == null ? null : utc(paidAt));
                    payPs.setObject(15, utc(createdAt));
                    payPs.setObject(16, utc(createdAt));
                    payPs.addBatch();

                    if (state.isPaid()
                            && paidAt != null
                            && !paidAt.isBefore(windowFromInclusive)
                            && paidAt.isBefore(windowToExclusive)) {
                        platformPaidCount++;
                        platformPaidCents += amountCents;
                        platformRefundedCents += refundedCents;
                        if ("mch_pay_01".equals(merchantId)) {
                            merchantPaidCount++;
                            merchantPaidCents += amountCents;
                            merchantRefundedCents += refundedCents;
                        }
                    }

                    if (idx <= 120) {
                        String voucherId = String.format("vch_hc_%04d", idx);
                        PaymentVoucherState vchState = vchStates[(idx + (idx / 6)) % vchStates.length];
                        String noteEnc = crypto.encryptField(
                                "payment_voucher", voucherId, "payer_note_enc", "高基数种子附言-" + idx);
                        String bankRef = vchState.isSubmitted() ? null : "HC_BANK_REF_" + idx;
                        var bankRefEnc = bankRef == null
                                ? null
                                : crypto.encryptWithBlindIndex(
                                        "payment_voucher",
                                        voucherId,
                                        "bank_reference_enc",
                                        BlindIndexScope.BANK_REFERENCE,
                                        bankRef);
                        vchPs.setString(1, voucherId);
                        vchPs.setString(2, ownerId);
                        vchPs.setString(3, merchantId);
                        vchPs.setString(4, payId);
                        vchPs.setString(5, noteEnc);
                        vchPs.setString(6, vchState.name());
                        vchPs.setString(7, vchState.isSubmitted() ? null : "fin_reviewer_01");
                        vchPs.setString(8, bankRefEnc == null ? null : bankRefEnc.ciphertext());
                        vchPs.setString(9, bankRefEnc == null ? null : bankRefEnc.blindIndex());
                        vchPs.setObject(10, utc(createdAt));
                        vchPs.setObject(11, utc(createdAt));
                        vchPs.addBatch();

                        evPs.setString(1, voucherId);
                        evPs.setInt(2, 1);
                        evPs.setString(3, "ev_hc_" + idx + "_1");
                        evPs.addBatch();
                    }

                    if (idx <= 180) {
                        String refundId = String.format("ref_hc_%04d", idx);
                        RefundOrderState refState = refStates[(idx + (idx / 6)) % refStates.length];
                        long refAmount = 1_000L + (idx * 10L);
                        Instant confirmedAt = refState.isSucceeded() ? createdAt.plus(10, ChronoUnit.MINUTES) : null;
                        String provRefNo = refState.isSucceeded() ? "HC_REF_TX_" + idx : null;
                        String refClaimBidx = provRefNo == null
                                ? null
                                : crypto.blindIndex(
                                        BlindIndexScope.PROVIDER_CLAIM, "REFUND:WECHAT:" + provRefNo);
                        String wxOutRefNo = refState.isRequested() ? null : "wx_ref_hc_" + idx;

                        refPs.setString(1, refundId);
                        refPs.setString(2, ownerId);
                        refPs.setString(3, merchantId);
                        refPs.setString(4, orderId);
                        refPs.setString(5, payId);
                        refPs.setString(6, "as_hc_" + idx);
                        refPs.setLong(7, refAmount);
                        refPs.setString(8, refState.name());
                        refPs.setString(9, provRefNo);
                        refPs.setString(10, refClaimBidx);
                        refPs.setString(11, wxOutRefNo);
                        refPs.setObject(12, confirmedAt == null ? null : utc(confirmedAt));
                        refPs.setString(13, "maker_01");
                        refPs.setString(14, refState.isRequested() ? null : "checker_01");
                        refPs.setObject(15, refState.isRequested() ? null : utc(createdAt.plus(2, ChronoUnit.MINUTES)));
                        refPs.setObject(16, confirmedAt == null ? null : utc(confirmedAt));
                        refPs.setString(17, "WECHAT");
                        refPs.setString(18, refState.isSucceeded() ? "SUCCESS" : refState.name());
                        refPs.setObject(19, utc(createdAt));
                        refPs.setObject(20, utc(createdAt));
                        refPs.addBatch();

                        if (refState.isSucceeded()
                                && confirmedAt != null
                                && !confirmedAt.isBefore(windowFromInclusive)
                                && confirmedAt.isBefore(windowToExclusive)) {
                            platformRefundCount++;
                            platformRefundAmountCents += refAmount;
                            if ("mch_pay_01".equals(merchantId)) {
                                merchantRefundCount++;
                                merchantRefundAmountCents += refAmount;
                            }
                        }
                    }

                    if (idx <= 80) {
                        clmPs.setString(1, "hcScope_" + ((idx - 1) % 4));
                        clmPs.setString(2, String.format("hc_key_%04d", idx));
                        clmPs.setString(3, "owner_hc_" + ((idx - 1) % 8));
                        clmPs.setObject(4, utc(createdAt));
                        clmPs.addBatch();
                    }
                }
                payPs.executeBatch();
                vchPs.executeBatch();
                evPs.executeBatch();
                refPs.executeBatch();
                clmPs.executeBatch();
                conn.commit();
            } catch (SQLException ex) {
                conn.rollback();
                throw ex;
            }
        }
        return new WindowExpectation(
                merchantPaidCount,
                merchantPaidCents,
                merchantRefundedCents,
                platformPaidCount,
                platformPaidCents,
                platformRefundedCents,
                merchantRefundCount,
                merchantRefundAmountCents,
                platformRefundCount,
                platformRefundAmountCents);
    }

    public static void analyzePaymentTables(DataSource dataSource) throws SQLException {
        List<String> tables = List.of(
                "payment_order",
                "payment_voucher",
                "payment_voucher_evidence",
                "refund_order",
                "unique_claim");
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            for (String table : tables) {
                stmt.execute("ANALYZE TABLE " + table);
            }
        }
    }

    public static String readRawStringColumn(
            DataSource dataSource, String table, String pkColumn, String pkValue, String targetColumn)
            throws SQLException {
        String sql = "SELECT " + targetColumn + " FROM " + table + " WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, pkValue);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    throw new IllegalStateException("未找到预期记录: " + table + "." + pkValue);
                }
                return rs.getString(1);
            }
        }
    }

    public static void updateRawStringColumn(
            DataSource dataSource,
            String table,
            String pkColumn,
            String pkValue,
            String targetColumn,
            String value)
            throws SQLException {
        String sql = "UPDATE " + table + " SET " + targetColumn + " = ? WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, value);
            ps.setString(2, pkValue);
            if (ps.executeUpdate() != 1) {
                throw new IllegalStateException("原始列更新影响行数异常: " + table + "." + pkValue);
            }
        }
    }

    public static void updateRawLongColumn(
            DataSource dataSource, String table, String pkColumn, String pkValue, String targetColumn, long value)
            throws SQLException {
        String sql = "UPDATE " + table + " SET " + targetColumn + " = ? WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setLong(1, value);
            ps.setString(2, pkValue);
            ps.executeUpdate();
        }
    }

    public static Instant readRawUtcInstant(
            DataSource dataSource, String table, String pkColumn, String pkValue, String targetColumn)
            throws SQLException {
        String sql = "SELECT " + targetColumn + " FROM " + table + " WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, pkValue);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) {
                    throw new IllegalStateException("未找到预期记录: " + table + "." + pkValue);
                }
                LocalDateTime dt = rs.getObject(1, LocalDateTime.class);
                if (dt == null) {
                    throw new IllegalStateException("预期非空 UTC 时间列为空: " + table + "." + targetColumn);
                }
                return dt.toInstant(ZoneOffset.UTC);
            }
        }
    }

    public static void updateRawUtcInstant(
            DataSource dataSource, String table, String pkColumn, String pkValue, String targetColumn, Instant value)
            throws SQLException {
        String sql = "UPDATE " + table + " SET " + targetColumn + " = ? WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setObject(1, utc(value));
            ps.setString(2, pkValue);
            if (ps.executeUpdate() != 1) {
                throw new IllegalStateException("原始时间列更新影响行数异常: " + table + "." + pkValue);
            }
        }
    }

    public static int countRawExactCaseRows(
            DataSource dataSource, String table, String column, String exactValue)
            throws SQLException {
        String sql = "SELECT COUNT(*) FROM "
                + table
                + " WHERE "
                + column
                + " = ? AND CAST("
                + column
                + " AS BINARY) = CAST(? AS BINARY)";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, exactValue);
            ps.setString(2, exactValue);
            try (ResultSet rs = ps.executeQuery()) {
                rs.next();
                return rs.getInt(1);
            }
        }
    }

    private static void seedUsers(
            DataSource dataSource, FieldCryptoSupport crypto, int count, LocalDateTime baseUtc)
            throws SQLException {
        String sql = """
                INSERT INTO user_account (id, version, login_enc, login_bidx, password_hash, enabled, created_at, updated_at)
                VALUES (?, 0, ?, ?, 'hash', 1, ?, ?)
                """;
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            for (int idx = 1; idx <= count; idx++) {
                String uid = String.format("usr_pay_%02d", idx);
                var enc = crypto.encryptWithBlindIndex(
                        "user_account", uid, "login_enc", BlindIndexScope.LOGIN, "pay_user_" + idx + "@yifulu.cn");
                ps.setString(1, uid);
                ps.setString(2, enc.ciphertext());
                ps.setString(3, enc.blindIndex());
                ps.setObject(4, baseUtc);
                ps.setObject(5, baseUtc);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void seedMerchants(
            DataSource dataSource, FieldCryptoSupport crypto, int count, LocalDateTime baseUtc)
            throws SQLException {
        String sql = """
                INSERT INTO merchant (
                    id, version, owner_id, legal_name_enc, qualification_ref_enc,
                    state, reason, payee_ref_enc, payee_ref_bidx, seller_type, created_at, updated_at
                ) VALUES (?, 0, ?, ?, ?, 'ACTIVE', '', ?, ?, 'SELF_OPERATED', ?, ?)
                """;
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            for (int idx = 1; idx <= count; idx++) {
                String mid = String.format("mch_pay_%02d", idx);
                String ownerId = String.format("usr_pay_%02d", idx);
                String legalEnc = crypto.encryptField("merchant", mid, "legal_name_enc", "易富路自营主体" + idx);
                String qualEnc = crypto.encryptField("merchant", mid, "qualification_ref_enc", "QUAL-" + idx);
                var payeeEnc = crypto.encryptWithBlindIndex(
                        "merchant", mid, "payee_ref_enc", BlindIndexScope.PAYEE_REF, "PAYEE_" + mid);
                ps.setString(1, mid);
                ps.setString(2, ownerId);
                ps.setString(3, legalEnc);
                ps.setString(4, qualEnc);
                ps.setString(5, payeeEnc.ciphertext());
                ps.setString(6, payeeEnc.blindIndex());
                ps.setObject(7, baseUtc);
                ps.setObject(8, baseUtc);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    private static void seedTradeOrders(
            DataSource dataSource,
            FieldCryptoSupport crypto,
            int userCount,
            int merchantCount,
            int orderCount,
            LocalDateTime baseUtc)
            throws SQLException {
        String sql = """
                INSERT INTO trade_order (
                    id, version, owner_id, merchant_id, scene, seller_type, source_quote_id,
                    goods_cents, freight_cents, total_cents, freight_held_cents, freight_paid_cents,
                    delivery_method, receiver_enc, phone_enc, phone_bidx, address_enc,
                    payee_ref_enc, state, payment_state, paid_at, created_at, expires_at, updated_at
                ) VALUES (
                    ?, 0, ?, ?, 'WHOLESALE', 'SELF_OPERATED', NULL,
                    10000, 0, 10000, 0, 0,
                    'SHIP', ?, ?, ?, ?,
                    ?, 'ACTIVE', 'PAID', ?, ?, ?, ?
                )
                """;
        LocalDateTime expiresUtc = utc(BASE_TIME.plus(2, ChronoUnit.HOURS));
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            for (int idx = 1; idx <= orderCount; idx++) {
                String orderId = idx <= 40
                        ? String.format("ord_core_%03d", idx)
                        : String.format("ord_hc_%04d", idx - 40);
                String ownerId = String.format("usr_pay_%02d", ((idx - 1) % userCount) + 1);
                String merchantId = String.format("mch_pay_%02d", ((idx - 1) % merchantCount) + 1);
                String receiverEnc = crypto.encryptField("trade_order", orderId, "receiver_enc", "收货人" + idx);
                var phoneEnc = crypto.encryptWithBlindIndex(
                        "trade_order", orderId, "phone_enc", BlindIndexScope.PHONE, "1380000" + (1000 + idx));
                String addressEnc = crypto.encryptField("trade_order", orderId, "address_enc", "义乌商贸城" + idx);
                String payeeEnc = crypto.encryptField(
                        "trade_order", orderId, "payee_ref_enc", "PAYEE_" + merchantId.toUpperCase(Locale.ROOT));
                ps.setString(1, orderId);
                ps.setString(2, ownerId);
                ps.setString(3, merchantId);
                ps.setString(4, receiverEnc);
                ps.setString(5, phoneEnc.ciphertext());
                ps.setString(6, phoneEnc.blindIndex());
                ps.setString(7, addressEnc);
                ps.setString(8, payeeEnc);
                ps.setObject(9, baseUtc);
                ps.setObject(10, baseUtc);
                ps.setObject(11, expiresUtc);
                ps.setObject(12, baseUtc);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    /** 资金域测试专用轻量 JDBC SQL 执行计数包装器。 */
    public static final class PaymentSqlCountingDataSource implements DataSource {
        private static final Set<String> EXECUTE_METHODS = Set.of(
                "execute",
                "executeQuery",
                "executeUpdate",
                "executeLargeUpdate",
                "executeBatch",
                "executeLargeBatch");

        private final DataSource delegate;
        private final AtomicInteger executedSqlCount = new AtomicInteger();

        public PaymentSqlCountingDataSource(DataSource delegate) {
            this.delegate = Objects.requireNonNull(delegate, "delegate");
        }

        public void resetCount() {
            executedSqlCount.set(0);
        }

        public int executedSqlCount() {
            return executedSqlCount.get();
        }

        @Override
        public Connection getConnection() throws SQLException {
            return wrapConnection(delegate.getConnection());
        }

        @Override
        public Connection getConnection(String username, String password) throws SQLException {
            return wrapConnection(delegate.getConnection(username, password));
        }

        @Override
        public PrintWriter getLogWriter() throws SQLException {
            return delegate.getLogWriter();
        }

        @Override
        public void setLogWriter(PrintWriter out) throws SQLException {
            delegate.setLogWriter(out);
        }

        @Override
        public void setLoginTimeout(int seconds) throws SQLException {
            delegate.setLoginTimeout(seconds);
        }

        @Override
        public int getLoginTimeout() throws SQLException {
            return delegate.getLoginTimeout();
        }

        @Override
        public Logger getParentLogger() throws SQLFeatureNotSupportedException {
            return delegate.getParentLogger();
        }

        @Override
        public <T> T unwrap(Class<T> iface) throws SQLException {
            if (iface.isInstance(this)) {
                return iface.cast(this);
            }
            return delegate.unwrap(iface);
        }

        @Override
        public boolean isWrapperFor(Class<?> iface) throws SQLException {
            return iface.isInstance(this) || delegate.isWrapperFor(iface);
        }

        private Connection wrapConnection(Connection rawConnection) {
            return (Connection) Proxy.newProxyInstance(
                    Connection.class.getClassLoader(),
                    new Class<?>[]{Connection.class},
                    (proxy, method, args) -> {
                        Object result = invoke(rawConnection, method, args);
                        if (result instanceof PreparedStatement prepared) {
                            return wrapStatement(prepared, PreparedStatement.class);
                        }
                        if (result instanceof Statement statement) {
                            return wrapStatement(statement, Statement.class);
                        }
                        return result;
                    });
        }

        private Object wrapStatement(Statement rawStatement, Class<?> iface) {
            return Proxy.newProxyInstance(
                    iface.getClassLoader(),
                    new Class<?>[]{iface},
                    (proxy, method, args) -> {
                        if (EXECUTE_METHODS.contains(method.getName())) {
                            executedSqlCount.incrementAndGet();
                        }
                        return invoke(rawStatement, method, args);
                    });
        }

        private static Object invoke(Object target, Method method, Object[] args) throws Throwable {
            try {
                return method.invoke(target, args);
            } catch (InvocationTargetException ex) {
                throw ex.getTargetException();
            }
        }
    }
}
