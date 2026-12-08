package com.yifulu.market.app.spring;

import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild;
import db.migration.V6__rebuild_catalog_history;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.flywaydb.core.api.output.MigrateResult;

/**
 * MySQL Flyway 迁移托管器：
 * 1. 空库从 V1 完整执行至最新迁移；
 * 2. 已手工执行过 V1~V3 的纯净存量 v2.1 库（表名白名单 + 实际列集合 + 主键列序 + 关键二级索引全部与
 *    market_schema_history 版本严格匹配）自动按对应版本 baseline 接管，并继续执行后续新迁移；
 * 3. 非空且含陌生表、无 market_schema_history、或历史版本号与实际列/索引结构漂移（半迁移损坏）的数据库
 *    严格拒绝自动 baseline 并抛出 FlywayException（fail-closed）。
 */
public final class MarketFlywayMigrator {
    private static final String DEFAULT_LOCATION = "classpath:db/migration";
    private static final String V2_DEFAULT_LOCATION = "classpath:db/migration-v2";
    private static final int MAX_LEGACY_SCHEMA_VERSION = 4;
    private static final Set<String> KNOWN_V21_TABLES = Set.of(
            "aggregate_snapshot", "unique_claim", "market_schema_history", "catalog_projection",
            "catalog_rebuild_state", "dashboard_order_fact", "dashboard_payment_fact",
            "dashboard_refund_fact", "dashboard_rebuild_state");

    private static final Set<String> V1_AGGREGATE_COLUMNS = Set.of(
            "aggregate_type", "aggregate_id", "owner_id", "merchant_id", "aggregate_state", "version", "payload");
    private static final List<String> V1_AGGREGATE_PK = List.of("aggregate_type", "aggregate_id");
    private static final Set<String> V1_AGGREGATE_INDEXES = Set.of("primary", "ix_owner", "ix_merchant", "ix_state");

    private static final Set<String> V1_CLAIM_COLUMNS = Set.of("claim_namespace", "claim_key", "owner_id");
    private static final List<String> V1_CLAIM_PK = List.of("claim_namespace", "claim_key");

    private static final Set<String> V1_HISTORY_COLUMNS = Set.of("version", "description", "installed_at");
    private static final List<String> V1_HISTORY_PK = List.of("version");

    private static final Set<String> V2_CATALOG_COLUMNS = Set.of(
            "listing_id", "scene", "merchant_id", "category", "spu_id", "sku_code", "sale_mode",
            "price_cents", "available_qty", "listing_state", "merchant_state", "expires_at_ms", "title");
    private static final List<String> V2_CATALOG_PK = List.of("listing_id");
    private static final Set<String> V2_CATALOG_INDEXES = Set.of(
            "primary", "ix_catalog_public", "ix_catalog_merchant", "ix_catalog_spu");

    private static final Map<String, List<String>> SECONDARY_KEYS = Map.of(
            "aggregate_snapshot.ix_owner", List.of("aggregate_type", "owner_id", "aggregate_id"),
            "aggregate_snapshot.ix_merchant", List.of("aggregate_type", "merchant_id", "aggregate_id"),
            "aggregate_snapshot.ix_state", List.of("aggregate_type", "aggregate_state", "aggregate_id"),
            "catalog_projection.ix_catalog_public",
            List.of("listing_state", "merchant_state", "scene", "category", "listing_id"),
            "catalog_projection.ix_catalog_merchant", List.of("merchant_id", "listing_state", "scene", "listing_id"),
            "catalog_projection.ix_catalog_spu", List.of("merchant_id", "spu_id", "listing_state", "listing_id"),
            "aggregate_snapshot.ix_type_updated", List.of("aggregate_type", "updated_at_ms DESC", "aggregate_id"),
            "aggregate_snapshot.ix_owner_updated",
            List.of("aggregate_type", "owner_id", "updated_at_ms DESC", "aggregate_id"),
            "aggregate_snapshot.ix_state_updated",
            List.of("aggregate_type", "aggregate_state", "updated_at_ms DESC", "aggregate_id"),
            "aggregate_snapshot.ix_merchant_updated",
            List.of("aggregate_type", "merchant_id", "updated_at_ms DESC", "aggregate_id"));

    private MarketFlywayMigrator() {
    }

    public static MigrateResult migrateIfEnabled(DataSource dataSource, Map<String, String> env,
            DiagnosticLogPort log) {
        if (!Boolean.parseBoolean(env.getOrDefault("FLYWAY_ENABLED", "true"))) {
            log.info("db.flyway.skipped", Map.of("reason", "FLYWAY_ENABLED=false"));
            return null;
        }
        boolean mysqlV2 = RelationalEngineFactory.STORE_BACKEND_MYSQL_V2
                .equals(env.getOrDefault("STORE_BACKEND", "file"));
        String defaultLocation = mysqlV2 ? resolveDefaultV2Location() : DEFAULT_LOCATION;
        String rawLocations = env.getOrDefault("FLYWAY_LOCATIONS", defaultLocation);
        String[] locations = Arrays.stream(rawLocations.split(","))
                .map(String::strip)
                .filter(s -> !s.isEmpty())
                .toArray(String[]::new);
        if (locations.length == 0) {
            locations = new String[]{defaultLocation};
        }
        if (mysqlV2) {
            return migrateRelationalV2(dataSource, log, locations);
        }
        var cipher = CatalogProjectionRebuild.migrationCipher(env);
        var resolvedLocations = locations;
        return V6__rebuild_catalog_history.withCipher(cipher,
                () -> migrate(dataSource, log, resolvedLocations));
    }

    static String resolveDefaultV2Location() {
        if (MarketFlywayMigrator.class.getClassLoader()
                .getResource("db/migration-v2/V1__identity_and_merchant.sql") != null) {
            return V2_DEFAULT_LOCATION;
        }
        if (Files.isRegularFile(Path.of("db", "migration-v2", "V1__identity_and_merchant.sql"))) {
            return "filesystem:db/migration-v2";
        }
        if (Files.isRegularFile(Path.of("..", "db", "migration-v2", "V1__identity_and_merchant.sql"))) {
            return "filesystem:../db/migration-v2";
        }
        return V2_DEFAULT_LOCATION;
    }

    /** 关系型 V2 专用迁移路径：仅执行 db/migration-v2（V1–V4），禁止接管或回放旧 aggregate_snapshot 迁移。 */
    public static MigrateResult migrateRelationalV2(DataSource dataSource, DiagnosticLogPort log, String... locations) {
        MigrateResult result = Flyway.configure()
                .dataSource(dataSource)
                .locations(locations)
                .validateMigrationNaming(true)
                .baselineOnMigrate(false)
                .load()
                .migrate();
        String effectiveVersion = result.targetSchemaVersion != null
                ? result.targetSchemaVersion
                : result.initialSchemaVersion;
        if (effectiveVersion == null || effectiveVersion.isBlank()) {
            throw new FlywayException("mysql-v2 未发现任何有效 V2 迁移脚本，locations=" + Arrays.toString(locations));
        }
        var fields = new LinkedHashMap<String, Object>();
        fields.put("mode", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2);
        fields.put("migrationsExecuted", result.migrationsExecuted);
        fields.put("initialSchemaVersion", result.initialSchemaVersion == null ? "EMPTY" : result.initialSchemaVersion);
        fields.put("targetSchemaVersion", effectiveVersion);
        log.info("db.flyway.migrated", fields);
        return result;
    }

    public static MigrateResult migrate(DataSource dataSource, DiagnosticLogPort log, String... locations) {
        BaselinePlan plan = inspectSchema(dataSource);
        var config = Flyway.configure()
                .dataSource(dataSource)
                .locations(locations)
                .validateMigrationNaming(true);
        if (plan.baselineOnMigrate()) {
            config.baselineOnMigrate(true)
                    .baselineVersion(String.valueOf(plan.legacyVersion()))
                    .baselineDescription("Adopt verified market_schema_history V" + plan.legacyVersion());
        } else {
            config.baselineOnMigrate(false);
        }
        MigrateResult result = config.load().migrate();
        var fields = new LinkedHashMap<String, Object>();
        fields.put("migrationsExecuted", result.migrationsExecuted);
        fields.put("initialSchemaVersion", result.initialSchemaVersion == null ? "EMPTY" : result.initialSchemaVersion);
        fields.put("targetSchemaVersion", result.targetSchemaVersion == null ? "NONE" : result.targetSchemaVersion);
        fields.put("adoptedLegacyBaseline", plan.baselineOnMigrate());
        log.info("db.flyway.migrated", fields);
        return result;
    }

    record BaselinePlan(boolean baselineOnMigrate, int legacyVersion) {}

    static BaselinePlan inspectSchema(DataSource dataSource) {
        try (Connection conn = dataSource.getConnection()) {
            Set<String> tables = listTablesLowerCase(conn);
            if (tables.isEmpty() || tables.contains("flyway_schema_history")) {
                return new BaselinePlan(false, 0);
            }
            if (!tables.contains("market_schema_history") || !tables.contains("aggregate_snapshot")
                    || !tables.contains("unique_claim") || !KNOWN_V21_TABLES.containsAll(tables)) {
                return new BaselinePlan(false, 0);
            }
            int maxVer;
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COALESCE(MAX(version), 0),MIN(version),COUNT(*) FROM market_schema_history");
                    ResultSet rs = ps.executeQuery()) {
                rs.next();
                maxVer = rs.getInt(1);
                if (maxVer >= 1 && (rs.getInt(2) != 1 || rs.getLong(3) != maxVer))
                    throw new FlywayException("Legacy schema drift: noncontiguous migration history");
            }
            if (maxVer < 1 || maxVer > MAX_LEGACY_SCHEMA_VERSION) {
                return new BaselinePlan(false, 0);
            }
            if (tables.contains("catalog_rebuild_state")) {
                if (maxVer != 4)
                    throw new FlywayException("Legacy schema drift: catalog_rebuild_state requires V4");
                requireColumnsAndIndexes(conn, maxVer, "catalog_rebuild_state", Set.of("generation", "ready"),
                        List.of("generation"), Set.of("primary"));
            }
            verifyLegacySchemaIntegrity(conn, tables, maxVer);
            return new BaselinePlan(true, maxVer);
        } catch (SQLException e) {
            throw new IllegalStateException("Failed to inspect MySQL schema before Flyway migration", e);
        }
    }

    private static void verifyLegacySchemaIntegrity(Connection conn, Set<String> tables, int maxVer)
            throws SQLException {
        requireColumnsAndIndexes(conn, maxVer, "aggregate_snapshot", V1_AGGREGATE_COLUMNS, V1_AGGREGATE_PK,
                V1_AGGREGATE_INDEXES);
        requireColumnsAndIndexes(conn, maxVer, "unique_claim", V1_CLAIM_COLUMNS, V1_CLAIM_PK, Set.of("primary"));
        requireColumnsAndIndexes(conn, maxVer, "market_schema_history", V1_HISTORY_COLUMNS, V1_HISTORY_PK,
                Set.of("primary"));

        if (maxVer >= 2 || tables.contains("catalog_projection")) {
            if (!tables.contains("catalog_projection")) {
                throw new FlywayException(
                        "Legacy schema drift: market_schema_history=" + maxVer + " but catalog_projection is missing");
            }
            requireColumnsAndIndexes(conn, maxVer, "catalog_projection", V2_CATALOG_COLUMNS, V2_CATALOG_PK,
                    V2_CATALOG_INDEXES);
        }

        verifyVersionColumn(conn, "payload_schema_version", "int", "1", maxVer >= 3);
        verifyVersionColumn(conn, "updated_at_ms", "bigint", "0", maxVer >= 4);
        if (maxVer >= 4) {
            Set<String> aggIndexes = listIndexNamesLowerCase(conn, "aggregate_snapshot");
            Set<String> v4Indexes = Set.of(
                    "ix_type_updated", "ix_owner_updated", "ix_merchant_updated", "ix_state_updated");
            if (!aggIndexes.containsAll(v4Indexes)) {
                throw new FlywayException(
                        "Legacy schema drift: market_schema_history=" + maxVer
                                + " but aggregate_snapshot V4 updated_at_ms indexes are missing; actual=" + aggIndexes);
            }
        }
    }

    private static void verifyVersionColumn(Connection connection, String name, String type, String defaultValue,
            boolean required) throws SQLException {
        try (var statement = connection.prepareStatement(
                "SELECT DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, COLUMN_TYPE FROM information_schema.COLUMNS"
                        + " WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='aggregate_snapshot' AND COLUMN_NAME=?")) {
            statement.setString(1, name);
            try (var rows = statement.executeQuery()) {
                if (!rows.next()) {
                    if (required)
                        throw new FlywayException("Legacy schema drift: aggregate_snapshot." + name + " is missing");
                } else if (!type.equals(rows.getString(1)) || !"NO".equals(rows.getString(2))
                        || !defaultValue.equals(rows.getString(3)) || !rows.getString(4).isEmpty()
                        || rows.getString(5).contains("unsigned")) {
                    throw new FlywayException("Legacy schema drift: incompatible aggregate_snapshot." + name);
                }
            }
        }
    }

    private static void requireColumnsAndIndexes(Connection conn, int maxVer, String table,
            Set<String> requiredColumns, List<String> expectedPk, Set<String> requiredIndexes) throws SQLException {
        Set<String> actualColumns = listColumnsLowerCase(conn, table);
        if (!actualColumns.containsAll(requiredColumns)) {
            throw new FlywayException("Legacy schema drift: market_schema_history=" + maxVer + " table " + table
                    + " missing required columns; actual=" + actualColumns);
        }
        List<String> actualPk = listPrimaryKeyColumnsLowerCase(conn, table);
        if (!actualPk.equals(expectedPk)) {
            throw new FlywayException("Legacy schema drift: market_schema_history=" + maxVer + " table " + table
                    + " primary key mismatch; expected=" + expectedPk + " actual=" + actualPk);
        }
        Set<String> actualIndexes = listIndexNamesLowerCase(conn, table);
        if (!actualIndexes.containsAll(requiredIndexes)) {
            throw new FlywayException("Legacy schema drift: market_schema_history=" + maxVer + " table " + table
                    + " missing required indexes; actual=" + actualIndexes);
        }
    }

    private static Set<String> listTablesLowerCase(Connection conn) throws SQLException {
        var tables = new LinkedHashSet<String>();
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()");
                ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                String name = rs.getString(1);
                if (name != null) {
                    tables.add(name.toLowerCase(Locale.ROOT));
                }
            }
        }
        return tables;
    }

    private static Set<String> listColumnsLowerCase(Connection conn, String table) throws SQLException {
        var cols = new LinkedHashSet<String>();
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?")) {
            ps.setString(1, table);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String col = rs.getString(1);
                    if (col != null) {
                        cols.add(col.toLowerCase(Locale.ROOT));
                    }
                }
            }
        }
        return cols;
    }

    private static List<String> listPrimaryKeyColumnsLowerCase(Connection conn, String table) throws SQLException {
        var pk = new ArrayList<String>();
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT COLUMN_NAME,SUB_PART,COLLATION FROM information_schema.STATISTICS "
                        + "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = 'PRIMARY' "
                        + "ORDER BY SEQ_IN_INDEX ASC")) {
            ps.setString(1, table);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String col = rs.getString(1);
                    if (col == null)
                        continue;
                    if (rs.getObject(2) != null || !"A".equals(rs.getString(3)))
                        throw new FlywayException("Legacy schema drift: incompatible primary key " + table);
                    pk.add(col.toLowerCase(Locale.ROOT));
                }
            }
        }
        return pk;
    }

    private static Set<String> listIndexNamesLowerCase(Connection conn, String table) throws SQLException {
        var idx = new LinkedHashSet<String>();
        var columns = new LinkedHashMap<String, List<String>>();
        try (PreparedStatement ps = conn.prepareStatement(
                "SELECT INDEX_NAME,COLUMN_NAME,COLLATION,SUB_PART,NON_UNIQUE,INDEX_TYPE,IS_VISIBLE"
                        + " FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?"
                        + " ORDER BY INDEX_NAME,SEQ_IN_INDEX")) {
            ps.setString(1, table);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String name = rs.getString(1).toLowerCase(Locale.ROOT);
                    idx.add(name);
                    if (!SECONDARY_KEYS.containsKey(table + "." + name))
                        continue;
                    String column = rs.getString(2);
                    if (column == null || rs.getObject(4) != null || rs.getInt(5) != 1
                            || !"BTREE".equals(rs.getString(6)) || !"YES".equals(rs.getString(7)))
                        throw new FlywayException("Legacy schema drift: incompatible index " + table + "." + name);
                    columns.computeIfAbsent(name, ignored -> new ArrayList<>())
                            .add(column.toLowerCase(Locale.ROOT) + ("D".equals(rs.getString(3)) ? " DESC" : ""));
                }
            }
        }
        columns.forEach((name, keys) -> {
            if (!keys.equals(SECONDARY_KEYS.get(table + "." + name)))
                throw new FlywayException("Legacy schema drift: wrong key parts for " + table + "." + name);
        });
        return idx;
    }
}
