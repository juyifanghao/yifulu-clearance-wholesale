package com.yifulu.market.app.mybatis.operations;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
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
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;

/**
 * 运维与对账域真实 MySQL 8.0.31 集成测试环境辅助工具。
 *
 * <p>严格遵守专属临时库前缀 {@code yifulu_phase2_ops_<uuid>_test} 与 {@code finally DROP DATABASE} 清理纪律；
 * 手写 JDBC 时间字段统一使用 {@code ps.setObject(idx, LocalDateTime)} 避免本地时区漂移。
 */
public final class OperationsMysqlTestEnv {
    public static final String TEMP_DB_PREFIX = "yifulu_phase2_ops_";
    public static final Instant BASE_TIME = Instant.parse("2026-12-07T06:00:00.123Z");
    private static final Pattern JDBC_BASE_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]*)(\\?.*)?$");
    private static final String AES_KEY_1_HEX = "202122232425262728292a2b2c2d2e2f101112131415161718191a1b1c1d1e1f";
    private static final String AES_KEY_2_HEX = "e0d1c2b3a495867768594a3b2c1d0e0f1f2e3d4c5b6a798897a6b5c4d3e2f100";
    private static final String HMAC_KEY_HEX = "55aa55aa55aa55aa55aa55aa55aa55aaffeeddccbbaa99887766554433221100";

    private OperationsMysqlTestEnv() {
    }

    /** 本机 MySQL 目标连接元数据。 */
    public record MysqlTarget(
            String adminJdbcUrl,
            String prefixUrl,
            String querySuffix,
            String user,
            String password) {}

    /** 生成符合规范的临时测试库名。 */
    public static String nextTempDbName() {
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        return TEMP_DB_PREFIX + suffix + "_test";
    }

    /** 从环境变量解析本机 MySQL 8.0 连接配置（严禁硬编码密码）。 */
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

    /** 构建测试用字段级加解密与盲索引组件（双密钥环，激活 k2）。 */
    public static FieldCryptoSupport createCryptoSupport() {
        FieldCipher cipher = FieldCipher.fromKeyringSpec(
                "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        return new FieldCryptoSupport(cipher, hasher);
    }

    /** 创建 Hikari 连接池（支持指定连接池大小与 {@code useAffectedRows=true} 模式）。 */
    public static HikariDataSource createPool(
            MysqlTarget target,
            String dbName,
            int maxPoolSize,
            boolean useAffectedRows) {
        String baseUrl = target.prefixUrl() + dbName + target.querySuffix();
        String jdbcUrl = useAffectedRows && !baseUrl.contains("useAffectedRows=")
                ? baseUrl + "&useAffectedRows=true"
                : baseUrl;
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(target.user());
        config.setPassword(target.password());
        config.setMaximumPoolSize(maxPoolSize);
        config.setMinimumIdle(1);
        return new HikariDataSource(config);
    }

    /** 打开管理员连接。 */
    public static Connection openAdminConnection(MysqlTarget target) throws SQLException {
        return DriverManager.getConnection(target.adminJdbcUrl(), target.user(), target.password());
    }

    /** 创建专属临时测试库。 */
    public static void recreateTempDatabase(Connection admin, String dbName) throws SQLException {
        requireTempDbName(dbName);
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            stmt.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    /** 彻底清理专属临时测试库（忽略非预期前缀以防误删）。 */
    public static void dropTempDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            return;
        }
        try (Statement stmt = admin.createStatement()) {
            stmt.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (SQLException ignored) {
        }
    }

    /** 预置用户主表记录满足 {@code evidence.owner_id} 外键约束，时间列统一使用 {@code setObject(LocalDateTime)}。 */
    public static void seedUsers(DataSource dataSource, FieldCryptoSupport crypto, int count) throws SQLException {
        LocalDateTime utcNow = toUtcLocalDateTime(BASE_TIME);
        try (Connection conn = dataSource.getConnection();
                PreparedStatement ps = conn.prepareStatement("""
                        INSERT INTO user_account (
                            id, version, login_enc, login_bidx, password_hash, enabled, created_at, updated_at
                        ) VALUES (?, 0, ?, ?, 'pbkdf2-sha256$210000$salt$hash', 1, ?, ?)
                        """)) {
            for (int idx = 1; idx <= count; idx++) {
                String uid = String.format(Locale.ROOT, "u_ops_%03d", idx);
                var enc = crypto.encryptWithBlindIndex(
                        "user_account", uid, "login_enc", BlindIndexScope.LOGIN, "ops_user_" + idx + "@yifulu.cn");
                ps.setString(1, uid);
                ps.setString(2, enc.ciphertext());
                ps.setString(3, enc.blindIndex());
                ps.setObject(4, utcNow);
                ps.setObject(5, utcNow);
                ps.addBatch();
            }
            ps.executeBatch();
        }
    }

    /** 对本切片覆盖的 9 张表执行 {@code ANALYZE TABLE} 更新统计信息。 */
    public static void analyzeOperationsTables(DataSource dataSource) throws SQLException {
        List<String> tables = List.of(
                "evidence",
                "review_record",
                "reconciliation",
                "reconciliation_mismatch",
                "command_receipt",
                "outbox_event",
                "inbox_entry",
                "audit_log",
                "scheduler_lease");
        try (Connection conn = dataSource.getConnection(); Statement stmt = conn.createStatement()) {
            for (String table : tables) {
                stmt.execute("ANALYZE TABLE " + table);
            }
        }
    }

    /** 读取指定表的原始字符串列（用于密文篡改测试）。 */
    public static String readRawStringColumn(
            DataSource dataSource,
            String table,
            String pkColumn,
            String pkValue,
            String targetColumn) throws SQLException {
        String sql = "SELECT " + targetColumn + " FROM " + table + " WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, pkValue);
            try (var rs = ps.executeQuery()) {
                assertTrue(rs.next(), "未找到预期记录: " + table + "." + pkValue);
                return rs.getString(1);
            }
        }
    }

    /** 覆写指定表的原始字符串列（用于验证 AAD 跨行搬运拦截与复原）。 */
    public static void updateRawStringColumn(
            DataSource dataSource,
            String table,
            String pkColumn,
            String pkValue,
            String targetColumn,
            String value) throws SQLException {
        String sql = "UPDATE " + table + " SET " + targetColumn + " = ? WHERE " + pkColumn + " = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, value);
            ps.setString(2, pkValue);
            assertEquals(1, ps.executeUpdate());
        }
    }

    /** 读取指定对账差异行的原始密文列。 */
    public static String readMismatchCipher(DataSource dataSource, String reconciliationId, int seqNo)
            throws SQLException {
        String sql = "SELECT detail_enc FROM reconciliation_mismatch WHERE reconciliation_id = ? AND seq_no = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, reconciliationId);
            ps.setInt(2, seqNo);
            try (var rs = ps.executeQuery()) {
                assertTrue(rs.next(), "未找到差异行: " + reconciliationId + ":" + seqNo);
                return rs.getString(1);
            }
        }
    }

    /** 覆写指定对账差异行的原始密文列（用于跨行/跨报告 AAD 搬运测试）。 */
    public static void updateMismatchCipher(
            DataSource dataSource,
            String reconciliationId,
            int seqNo,
            String detailEnc) throws SQLException {
        String sql = "UPDATE reconciliation_mismatch SET detail_enc = ? WHERE reconciliation_id = ? AND seq_no = ?";
        try (Connection conn = dataSource.getConnection(); PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, detailEnc);
            ps.setString(2, reconciliationId);
            ps.setInt(3, seqNo);
            assertEquals(1, ps.executeUpdate());
        }
    }

    /** 生成指定字符长度的中文文本。 */
    public static String repeatChinese(String unit, int targetChars) {
        var builder = new StringBuilder(targetChars);
        while (builder.length() < targetChars) {
            builder.append(unit);
        }
        return builder.substring(0, targetChars);
    }

    /** 将 Instant 截断至毫秒并转为 UTC LocalDateTime。 */
    public static LocalDateTime toUtcLocalDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    private static void requireTempDbName(String dbName) {
        if (!dbName.startsWith(TEMP_DB_PREFIX) || !dbName.endsWith("_test")) {
            throw new IllegalArgumentException("拒绝操作非专属临时测试库: " + dbName);
        }
    }
}
