package com.yifulu.market;

import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.logging.StructuredJsonLogger;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Map;
import org.junit.jupiter.api.io.TempDir;
import com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.flywaydb.core.api.exception.FlywayValidateException;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 真实 MySQL 8 Flyway 生命周期集成验证（随 -Pmysql-it 执行，所有临时 *_test 库随用随删）：
 * 1. 已预置 V1~V3 的存量库自动按 baseline=3 接管，二次启动幂等零迁移；
 * 2. V3 迁移脚本在已含 payload_schema_version 列的库上重复执行零报错；
 * 3. 全新空白库从 V1 自动迁移至 V3 并通过 JdbcUnitOfWork.healthy() 探活；
 * 4. 仅执行过 V1~V2 的旧库自动按 baseline=2 接管并精准补齐 V3；
 * 5. 非空且无 market_schema_history 的异构库（模拟误连旧 v1.7 库）严格拒绝覆盖（fail-closed）。
 */
class FlywayMySqlIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");

    private static String testJdbcUrl() {
        String baseJdbcUrl = System.getenv("MYSQL_TEST_URL");
        String allow = System.getenv("ALLOW_TEST_DATABASE");
        if (!"true".equals(allow) || baseJdbcUrl == null
                || !baseJdbcUrl.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?")) {
            throw new IllegalArgumentException(
                    "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL pointing to a dedicated *_test database");
        }
        return baseJdbcUrl;
    }

    @Test
    void flywayColdStartBaselineAdoptionV2UpgradeIdempotentV3AndForeignDbGuard(@TempDir Path blobs) throws Exception {
        String baseJdbcUrl = testJdbcUrl();
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");

        List<String> logLines = new ArrayList<>();
        DiagnosticLogPort log = new StructuredJsonLogger(Clock.systemUTC(), logLines::add);

        // 1) 存量 V1~V4 数据库自动按 market_schema_history=4 接管，二次迁移幂等无副作用
        try (HikariDataSource existingPool = pool(baseJdbcUrl, user, password)) {
            MigrateResult first = MarketFlywayMigrator.migrate(existingPool, log, "classpath:db/migration");
            assertEquals("9", first.targetSchemaVersion == null ? "9" : first.targetSchemaVersion);

            MigrateResult second = MarketFlywayMigrator.migrate(existingPool, log, "classpath:db/migration");
            assertEquals(0, second.migrationsExecuted);

            // 2) V3、V4、V8 与 V9 SQL 脚本直接二次执行必须幂等成功
            executeClasspathSql(existingPool, "db/migration/V3__aggregate_payload_schema_version.sql");
            executeClasspathSql(existingPool, "db/migration/V4__aggregate_updated_at_index.sql");
            executeClasspathSql(existingPool, "db/migration/V8__dashboard_projection_version_guard.sql");
            executeClasspathSql(existingPool, "db/migration/V9__query_and_projection_covering_indexes.sql");
            assertTrue(columnExists(existingPool, "aggregate_snapshot", "payload_schema_version"));
            assertTrue(columnExists(existingPool, "aggregate_snapshot", "updated_at_ms"));
            assertTrue(columnExists(existingPool, "dashboard_order_fact", "aggregate_version"));
            assertTrue(columnExists(existingPool, "dashboard_order_fact", "snapshot_updated_at_ms"));
            try (Connection c = existingPool.getConnection(); Statement st = c.createStatement()) {
                assertEquals(11, v9CoveringIndexCount(st));
            }
        }

        Matcher matcher = JDBC_DB_PATTERN.matcher(baseJdbcUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseJdbcUrl);
        String prefixUrl = matcher.group(1);
        String querySuffix = matcher.group(3) == null ? "" : matcher.group(3);
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String coldDb = "yifulu_fw_cold_" + suffix + "_test";
        String v2Db = "yifulu_fw_v2_" + suffix + "_test";
        String v3Db = "yifulu_fw_v3_" + suffix + "_test";
        String foreignDb = "yifulu_fw_v17_" + suffix + "_test";

        try (Connection admin = DriverManager.getConnection(baseJdbcUrl, user, password)) {
            recreateDatabase(admin, coldDb);
            recreateDatabase(admin, v2Db);
            recreateDatabase(admin, v3Db);
            recreateDatabase(admin, foreignDb);
            try {
                // 3) 全新空白库冷启动执行 V1 -> V9
                try (HikariDataSource coldPool = pool(prefixUrl + coldDb + querySuffix, user, password)) {
                    MigrateResult coldRes = MarketFlywayMigrator.migrate(coldPool, log, "classpath:db/migration");
                    assertEquals(9, coldRes.migrationsExecuted);
                    assertEquals("9", coldRes.targetSchemaVersion);
                    assertTrue(columnExists(coldPool, "aggregate_snapshot", "payload_schema_version"));
                    assertTrue(columnExists(coldPool, "aggregate_snapshot", "updated_at_ms"));
                    try (Connection c = coldPool.getConnection(); Statement st = c.createStatement()) {
                        assertEquals(11, v9CoveringIndexCount(st));
                    }
                    var uow = new JdbcUnitOfWork(coldPool, new RecordJsonCodec());
                    assertTrue(uow.healthy());
                }

                // 4) 停留在 V2 的存量库自动 baseline=2 并补执行 V3 + V4
                try (HikariDataSource v2Pool = pool(prefixUrl + v2Db + querySuffix, user, password)) {
                    executeClasspathSql(v2Pool, "db/migration/V1__market_aggregate_store.sql");
                    String legacyUrl = prefixUrl + v2Db + querySuffix;
                    try (var connection = v2Pool.getConnection(); var sql = connection.createStatement()) {
                        sql.executeUpdate(
                                "INSERT INTO aggregate_snapshot(aggregate_type,aggregate_id,owner_id,version,payload) "
                                        + "VALUES('Session','old','buyer',0,JSON_OBJECT('id','old','ownerId','buyer','version',0,"
                                        + "'expiresAt','2026-01-01T00:00:00Z','revoked',false))");
                    }
                    assertEquals(1, RestoreIntegrityVerifier.verify(legacyUrl, user, password, blobs, Map.of())
                            .decodedAggregates());
                    executeClasspathSql(v2Pool, "db/migration/V2__catalog_search_projection.sql");
                    assertEquals(1, RestoreIntegrityVerifier.verify(legacyUrl, user, password, blobs, Map.of())
                            .decodedAggregates());
                    assertFalse(columnExists(v2Pool, "aggregate_snapshot", "payload_schema_version"));

                    try (var conn = v2Pool.getConnection(); var st = conn.createStatement()) {
                        // Index names are local to tables. A harmless extra key must not block adoption.
                        st.execute("CREATE INDEX ix_owner ON unique_claim(owner_id)");
                        st.execute(
                                "ALTER TABLE unique_claim DROP PRIMARY KEY, ADD PRIMARY KEY(claim_namespace,claim_key(16))");
                        assertTrue(assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(v2Pool, log, "classpath:db/migration"))
                                .getMessage().contains("primary key unique_claim"));
                        assertFalse(columnExists(v2Pool, "flyway_schema_history", "version"));
                        st.execute(
                                "ALTER TABLE unique_claim DROP PRIMARY KEY, ADD PRIMARY KEY(claim_namespace,claim_key)");
                    }
                    MigrateResult upgRes = MarketFlywayMigrator.migrate(v2Pool, log, "classpath:db/migration");
                    assertEquals(7, upgRes.migrationsExecuted);
                    assertEquals("9", upgRes.targetSchemaVersion);
                    assertTrue(columnExists(v2Pool, "aggregate_snapshot", "payload_schema_version"));
                    assertTrue(columnExists(v2Pool, "aggregate_snapshot", "updated_at_ms"));
                    try (var connection = v2Pool.getConnection(); var sql = connection.createStatement()) {
                        sql.execute("ALTER TABLE aggregate_snapshot DROP COLUMN payload_schema_version");
                        assertTrue(assertThrows(IllegalStateException.class,
                                () -> RestoreIntegrityVerifier.verify(legacyUrl, user, password, blobs, Map.of()))
                                .getMessage().contains("Missing payload_schema_version"));
                        sql.execute("DELETE FROM market_schema_history WHERE version>=3");
                        assertTrue(assertThrows(IllegalStateException.class,
                                () -> RestoreIntegrityVerifier.verify(legacyUrl, user, password, blobs, Map.of()))
                                .getMessage().contains("Flyway history"));
                    }
                }

                // 4b) 停留在 V3 的存量库自动 baseline=3 并精准补执行 V4
                try (HikariDataSource v3Pool = pool(prefixUrl + v3Db + querySuffix, user, password)) {
                    executeClasspathSql(v3Pool, "db/migration/V1__market_aggregate_store.sql");
                    executeClasspathSql(v3Pool, "db/migration/V2__catalog_search_projection.sql");
                    executeClasspathSql(v3Pool, "db/migration/V3__aggregate_payload_schema_version.sql");
                    assertFalse(columnExists(v3Pool, "aggregate_snapshot", "updated_at_ms"));

                    try (var conn = v3Pool.getConnection(); var st = conn.createStatement()) {
                        st.execute("ALTER TABLE aggregate_snapshot ADD COLUMN updated_at_ms INT NOT NULL DEFAULT 0");
                        assertTrue(assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(v3Pool, log, "classpath:db/migration"))
                                .getMessage().contains("incompatible aggregate_snapshot.updated_at_ms"));
                        assertFalse(columnExists(v3Pool, "flyway_schema_history", "version"));
                        st.execute("ALTER TABLE aggregate_snapshot MODIFY updated_at_ms BIGINT NOT NULL DEFAULT 0");
                        st.execute(
                                "CREATE INDEX ix_type_updated ON aggregate_snapshot(aggregate_type,updated_at_ms,aggregate_id)");
                        assertTrue(assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(v3Pool, log, "classpath:db/migration"))
                                .getMessage().contains("aggregate_snapshot.ix_type_updated"));
                        st.execute("ALTER TABLE aggregate_snapshot DROP INDEX ix_type_updated");
                        st.execute("INSERT INTO unique_claim VALUES ('drill','receipt','preserved')");
                        st.execute("ALTER TABLE market_schema_history ADD CONSTRAINT ck_drill_stop CHECK(version < 4)");
                        assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(v3Pool, log, "classpath:db/migration"));
                        assertEquals(4,
                                scalar(st, "SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS"
                                        + " WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='aggregate_snapshot'"
                                        + " AND INDEX_NAME IN ('ix_type_updated','ix_state_updated','ix_owner_updated','ix_merchant_updated')"));
                        assertEquals(1, scalar(st,
                                "SELECT COUNT(*) FROM flyway_schema_history WHERE version='4' AND success=0"));
                        assertEquals(3, scalar(st, "SELECT MAX(version) FROM market_schema_history"));
                        st.execute("ALTER TABLE market_schema_history DROP CHECK ck_drill_stop");
                        // Flyway keeps the failed migration until the operator verifies the durable DDL and repairs history.
                        assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(v3Pool, log, "classpath:db/migration"));
                        assertEquals(1, scalar(st, "SELECT COUNT(*) FROM unique_claim WHERE claim_namespace='drill'"
                                + " AND claim_key='receipt' AND owner_id='preserved'"));
                        org.flywaydb.core.Flyway.configure().dataSource(v3Pool).locations("classpath:db/migration")
                                .load().repair();
                    }

                    MigrateResult upgV3Res = MarketFlywayMigrator.migrate(v3Pool, log, "classpath:db/migration");
                    assertEquals(6, upgV3Res.migrationsExecuted);
                    assertEquals("9", upgV3Res.targetSchemaVersion);
                    assertTrue(columnExists(v3Pool, "aggregate_snapshot", "updated_at_ms"));
                    try (var conn = v3Pool.getConnection(); var st = conn.createStatement()) {
                        assertEquals(1, scalar(st,
                                "SELECT COUNT(*) FROM flyway_schema_history WHERE version='4' AND success=1"));
                        assertEquals(1, scalar(st, "SELECT COUNT(*) FROM market_schema_history WHERE version=4"));
                        assertEquals(1, scalar(st,
                                "SELECT COUNT(*) FROM unique_claim WHERE claim_namespace='drill' AND owner_id='preserved'"));
                    }
                }

                // 5) 非空异构数据库（无 market_schema_history，或混有旧 v1.7 表）均必须拒绝自动 baseline 覆盖
                try (HikariDataSource foreignPool = pool(prefixUrl + foreignDb + querySuffix, user, password)) {
                    try (Connection c = foreignPool.getConnection(); Statement st = c.createStatement()) {
                        st.execute("CREATE TABLE legacy_v17_orders (id BIGINT PRIMARY KEY)");
                    }
                    assertThrows(FlywayException.class,
                            () -> MarketFlywayMigrator.migrate(foreignPool, log, "classpath:db/migration"));

                    // 即便误将 V1 导入了含旧 v1.7 表的库，因存在非白名单表也必须拒绝自动 baseline
                    executeClasspathSql(foreignPool, "db/migration/V1__market_aggregate_store.sql");
                    assertThrows(FlywayException.class,
                            () -> MarketFlywayMigrator.migrate(foreignPool, log, "classpath:db/migration"));
                }

                // 6) 历史版本与实际列/索引漂移 & 半迁移恢复校验
                String driftV3Db = "yifulu_fw_drift3_" + suffix + "_test";
                String driftIdxDb = "yifulu_fw_drift2_" + suffix + "_test";
                String partialV3Db = "yifulu_fw_part3_" + suffix + "_test";
                String corruptV2Db = "yifulu_fw_bad2_" + suffix + "_test";
                recreateDatabase(admin, driftV3Db);
                recreateDatabase(admin, driftIdxDb);
                recreateDatabase(admin, partialV3Db);
                recreateDatabase(admin, corruptV2Db);
                try {
                    // 6a) market_schema_history=3 但缺少 payload_schema_version 列 -> 必须拒绝虚假 baseline=3
                    try (HikariDataSource driftV3Pool = pool(prefixUrl + driftV3Db + querySuffix, user, password)) {
                        executeClasspathSql(driftV3Pool, "db/migration/V1__market_aggregate_store.sql");
                        executeClasspathSql(driftV3Pool, "db/migration/V2__catalog_search_projection.sql");
                        try (Connection c = driftV3Pool.getConnection(); Statement st = c.createStatement()) {
                            st.execute("INSERT INTO market_schema_history(version, description) VALUES (3, 'forged')");
                        }
                        assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(driftV3Pool, log, "classpath:db/migration"));
                    }

                    // 6b) market_schema_history=2 但关键索引 ix_catalog_public 被误删 -> 必须拒绝漂移库接管
                    try (HikariDataSource driftIdxPool = pool(prefixUrl + driftIdxDb + querySuffix, user, password)) {
                        executeClasspathSql(driftIdxPool, "db/migration/V1__market_aggregate_store.sql");
                        executeClasspathSql(driftIdxPool, "db/migration/V2__catalog_search_projection.sql");
                        try (Connection c = driftIdxPool.getConnection(); Statement st = c.createStatement()) {
                            st.execute("ALTER TABLE catalog_projection DROP INDEX ix_catalog_public");
                        }
                        assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(driftIdxPool, log, "classpath:db/migration"));
                        try (Connection c = driftIdxPool.getConnection(); Statement st = c.createStatement()) {
                            st.execute("ALTER TABLE catalog_projection ADD INDEX ix_catalog_public (listing_id)");
                            assertThrows(FlywayException.class,
                                    () -> MarketFlywayMigrator.migrate(driftIdxPool, log, "classpath:db/migration"));
                            st.execute("ALTER TABLE catalog_projection DROP INDEX ix_catalog_public,"
                                    + " ADD INDEX ix_catalog_public(listing_state,merchant_state,scene,category,listing_id)");
                            st.executeUpdate("DELETE FROM market_schema_history WHERE version=1");
                            assertThrows(FlywayException.class,
                                    () -> MarketFlywayMigrator.migrate(driftIdxPool, log, "classpath:db/migration"));
                        }
                    }

                    // 6c) V3 半迁移中断（列已加成功但未写 version=3 记录，history 停在 2）-> 自动按 2 接管并幂等跑完 V3 + V4
                    try (HikariDataSource partialV3Pool = pool(prefixUrl + partialV3Db + querySuffix, user, password)) {
                        executeClasspathSql(partialV3Pool, "db/migration/V1__market_aggregate_store.sql");
                        executeClasspathSql(partialV3Pool, "db/migration/V2__catalog_search_projection.sql");
                        try (Connection c = partialV3Pool.getConnection(); Statement st = c.createStatement()) {
                            st.execute(
                                    "ALTER TABLE aggregate_snapshot ADD COLUMN payload_schema_version INT NOT NULL DEFAULT 1");
                        }
                        MigrateResult healed = MarketFlywayMigrator.migrate(partialV3Pool, log,
                                "classpath:db/migration");
                        assertEquals(7, healed.migrationsExecuted);
                        assertEquals("9", healed.targetSchemaVersion);
                        assertTrue(columnExists(partialV3Pool, "aggregate_snapshot", "updated_at_ms"));
                    }

                    // 6d) V2 残缺建表（history=1，但残留缺列的 catalog_projection）-> 必须拒绝自动 baseline，防止 IF NOT EXISTS 掩盖残表
                    try (HikariDataSource corruptV2Pool = pool(prefixUrl + corruptV2Db + querySuffix, user, password)) {
                        executeClasspathSql(corruptV2Pool, "db/migration/V1__market_aggregate_store.sql");
                        try (Connection c = corruptV2Pool.getConnection(); Statement st = c.createStatement()) {
                            st.execute("CREATE TABLE catalog_projection (listing_id VARCHAR(100) PRIMARY KEY)");
                        }
                        assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(corruptV2Pool, log, "classpath:db/migration"));
                    }

                    // 6e) market_schema_history=4 但缺少 updated_at_ms 列或 V4 索引 -> 必须拒绝虚假 baseline=4
                    String driftV4Db = "yifulu_fw_drift4_" + suffix + "_test";
                    recreateDatabase(admin, driftV4Db);
                    try (HikariDataSource driftV4Pool = pool(prefixUrl + driftV4Db + querySuffix, user, password)) {
                        executeClasspathSql(driftV4Pool, "db/migration/V1__market_aggregate_store.sql");
                        executeClasspathSql(driftV4Pool, "db/migration/V2__catalog_search_projection.sql");
                        executeClasspathSql(driftV4Pool, "db/migration/V3__aggregate_payload_schema_version.sql");
                        try (Connection c = driftV4Pool.getConnection(); Statement st = c.createStatement()) {
                            st.execute("INSERT INTO market_schema_history(version, description) VALUES (4, 'forged')");
                        }
                        assertThrows(FlywayException.class,
                                () -> MarketFlywayMigrator.migrate(driftV4Pool, log, "classpath:db/migration"));
                    } finally {
                        dropDatabaseQuietly(admin, driftV4Db);
                    }
                } finally {
                    dropDatabaseQuietly(admin, driftV3Db);
                    dropDatabaseQuietly(admin, driftIdxDb);
                    dropDatabaseQuietly(admin, partialV3Db);
                    dropDatabaseQuietly(admin, corruptV2Db);
                }
            } finally {
                dropDatabaseQuietly(admin, coldDb);
                dropDatabaseQuietly(admin, v2Db);
                dropDatabaseQuietly(admin, v3Db);
                dropDatabaseQuietly(admin, foreignDb);
            }
        }

        assertTrue(logLines.stream().anyMatch(l -> l.contains("\"event\":\"db.flyway.migrated\"")));
    }

    @Test
    void repairsV4AfterOnlyTheFirstIndexWasCommitted() throws Exception {
        String baseUrl = testJdbcUrl();
        Matcher url = JDBC_DB_PATTERN.matcher(baseUrl);
        assertTrue(url.matches());
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        String schema = "yifulu_fw_partial4_" + UUID.randomUUID().toString().replace("-", "") + "_test";
        String jdbcUrl = url.group(1) + schema + (url.group(3) == null ? "" : url.group(3));
        String migrations = "classpath:db/migration";
        var firstIndex = Map.of("ix_type_updated", "aggregate_type:A,updated_at_ms:D,aggregate_id:A");
        try (var admin = DriverManager.getConnection(baseUrl, user, password)) {
            recreateDatabase(admin, schema);
            try (var ds = pool(jdbcUrl, user, password);
                    var conn = ds.getConnection();
                    var st = conn.createStatement()) {
                Flyway.configure().dataSource(ds).locations(migrations).target("3").load().migrate();
                st.executeUpdate("INSERT INTO unique_claim VALUES ('partial-v4','receipt','preserved')");
                // A managed V3 schema: the first V4 index needs no owner_id, the second one does.
                st.execute("ALTER TABLE aggregate_snapshot RENAME COLUMN owner_id TO drill_owner_id");
                var failure = assertThrows(FlywayException.class,
                        () -> MarketFlywayMigrator.migrate(ds, DiagnosticLogPort.NOOP, migrations));
                assertTrue(failure.getMessage().contains("owner_id"), failure::getMessage);
                assertEquals(firstIndex, v4IndexDefinitions(st));
                assertEquals(1,
                        scalar(st, "SELECT COUNT(*) FROM flyway_schema_history WHERE version='4' AND success=0"));
                assertEquals(3, scalar(st, "SELECT MAX(version) FROM market_schema_history"));

                st.execute("ALTER TABLE aggregate_snapshot RENAME COLUMN drill_owner_id TO owner_id");
                assertThrows(FlywayValidateException.class,
                        () -> MarketFlywayMigrator.migrate(ds, DiagnosticLogPort.NOOP, migrations));
                Flyway.configure().dataSource(ds).locations(migrations).load().repair();
                assertEquals(firstIndex, v4IndexDefinitions(st));
                assertEquals(0, scalar(st, "SELECT COUNT(*) FROM flyway_schema_history WHERE version='4'"));

                var recovered = MarketFlywayMigrator.migrate(ds, DiagnosticLogPort.NOOP, migrations);
                assertEquals(6, recovered.migrationsExecuted);
                assertEquals("9", recovered.targetSchemaVersion);
                assertEquals(Map.of(
                        "ix_type_updated", firstIndex.get("ix_type_updated"),
                        "ix_owner_updated", "aggregate_type:A,owner_id:A,updated_at_ms:D,aggregate_id:A",
                        "ix_merchant_updated", "aggregate_type:A,merchant_id:A,updated_at_ms:D,aggregate_id:A",
                        "ix_state_updated", "aggregate_type:A,aggregate_state:A,updated_at_ms:D,aggregate_id:A"),
                        v4IndexDefinitions(st));
                assertEquals(1,
                        scalar(st, "SELECT COUNT(*) FROM flyway_schema_history WHERE version='4' AND success=1"));
                assertEquals(1, scalar(st, "SELECT COUNT(*) FROM market_schema_history WHERE version=4"));
                assertEquals(1, scalar(st, "SELECT COUNT(*) FROM unique_claim WHERE claim_namespace='partial-v4'"
                        + " AND claim_key='receipt' AND owner_id='preserved'"));
                assertEquals(0,
                        MarketFlywayMigrator.migrate(ds, DiagnosticLogPort.NOOP, migrations).migrationsExecuted);
            } finally {
                dropDatabaseQuietly(admin, schema);
            }
        }
    }

    private static Map<String, String> v4IndexDefinitions(Statement st) throws Exception {
        var indexes = new HashMap<String, String>();
        try (var rows = st.executeQuery("SELECT INDEX_NAME,"
                + " GROUP_CONCAT(CONCAT(COLUMN_NAME, ':', COLLATION) ORDER BY SEQ_IN_INDEX)"
                + " FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='aggregate_snapshot'"
                + " AND INDEX_NAME IN ('ix_type_updated','ix_owner_updated','ix_merchant_updated','ix_state_updated')"
                + " GROUP BY INDEX_NAME")) {
            while (rows.next())
                indexes.put(rows.getString(1), rows.getString(2));
        }
        return indexes;
    }

    private static int v9CoveringIndexCount(Statement st) throws Exception {
        return scalar(st, "SELECT COUNT(DISTINCT CONCAT(TABLE_NAME, '.', INDEX_NAME))"
                + " FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()"
                + " AND (TABLE_NAME, INDEX_NAME) IN ("
                + "('aggregate_snapshot','ix_merchant_state'),"
                + "('catalog_projection','ix_catalog_public_browse'),"
                + "('catalog_projection','ix_catalog_public_scene'),"
                + "('catalog_projection','ix_catalog_platform_metrics'),"
                + "('catalog_projection','ix_catalog_merchant_metrics'),"
                + "('dashboard_payment_fact','ix_dash_pay_state_paid_cov'),"
                + "('dashboard_payment_fact','ix_dash_pay_merch_state_paid_cov'),"
                + "('dashboard_refund_fact','ix_dash_ref_state_time_cov'),"
                + "('dashboard_refund_fact','ix_dash_ref_merch_state_time_cov'),"
                + "('dashboard_order_fact','ix_dash_order_state_ship'),"
                + "('dashboard_order_fact','ix_dash_order_paid_join'))");
    }

    private static HikariDataSource pool(String url, String user, String password) {
        var cfg = new HikariConfig();
        cfg.setJdbcUrl(url);
        cfg.setUsername(user);
        cfg.setPassword(password);
        cfg.setMaximumPoolSize(4);
        cfg.setMinimumIdle(1);
        return new HikariDataSource(cfg);
    }

    private static void recreateDatabase(Connection admin, String dbName) throws Exception {
        if (!dbName.endsWith("_test"))
            throw new IllegalArgumentException("Refusing non-test schema: " + dbName);
        try (Statement st = admin.createStatement()) {
            st.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            st.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    private static void dropDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.endsWith("_test"))
            return;
        try (Statement st = admin.createStatement()) {
            st.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (Exception ignored) {
        }
    }

    private static void executeClasspathSql(HikariDataSource ds, String resourcePath) throws Exception {
        String sql;
        try (InputStream in = FlywayMySqlIT.class.getClassLoader().getResourceAsStream(resourcePath)) {
            if (in == null)
                throw new IllegalStateException("Missing resource: " + resourcePath);
            sql = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
        var cleaned = new StringBuilder();
        for (String line : sql.split("\r?\n")) {
            if (!line.stripLeading().startsWith("--")) {
                cleaned.append(line).append('\n');
            }
        }
        try (Connection c = ds.getConnection(); Statement st = c.createStatement()) {
            for (String statement : cleaned.toString().split(";")) {
                String trimmed = statement.strip();
                if (!trimmed.isEmpty()) {
                    st.execute(trimmed);
                }
            }
        }
    }

    private static int scalar(Statement statement, String sql) throws Exception {
        try (ResultSet rows = statement.executeQuery(sql)) {
            assertTrue(rows.next());
            return rows.getInt(1);
        }
    }

    private static boolean columnExists(HikariDataSource ds, String table, String column) throws Exception {
        try (Connection c = ds.getConnection();
                var ps = c.prepareStatement(
                        "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?")) {
            ps.setString(1, table);
            ps.setString(2, column);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next();
            }
        }
    }
}
