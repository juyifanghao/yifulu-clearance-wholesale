package com.yifulu.market.app.spring;

import com.yifulu.market.domain.shared.DiagnosticLogPort;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;

/**
 * MySQL Flyway 迁移托管器：
 * 1. 空库从 V1 完整执行至最新迁移；
 * 2. 已手工执行过 V1~V3 的纯净存量 v2.1 库（仅含已知 v2.1 表且含 market_schema_history）自动按
 *    market_schema_history 最大版本 baseline 接管，并继续执行后续新迁移；
 * 3. 非空且含陌生表或无合法 market_schema_history 的数据库（如误连旧 v1.7 库）保持 baselineOnMigrate=false 拒绝覆盖。
 */
public final class MarketFlywayMigrator {
    private static final String DEFAULT_LOCATION = "classpath:db/migration";
    private static final int MAX_LEGACY_SCHEMA_VERSION = 3;
    private static final Set<String> KNOWN_V21_TABLES = Set.of(
            "aggregate_snapshot", "unique_claim", "market_schema_history", "catalog_projection");

    private MarketFlywayMigrator() {
    }

    public static MigrateResult migrateIfEnabled(DataSource dataSource, Map<String, String> env,
            DiagnosticLogPort log) {
        if (!Boolean.parseBoolean(env.getOrDefault("FLYWAY_ENABLED", "true"))) {
            log.info("db.flyway.skipped", Map.of("reason", "FLYWAY_ENABLED=false"));
            return null;
        }
        String rawLocations = env.getOrDefault("FLYWAY_LOCATIONS", DEFAULT_LOCATION);
        String[] locations = Arrays.stream(rawLocations.split(","))
                .map(String::strip)
                .filter(s -> !s.isEmpty())
                .toArray(String[]::new);
        if (locations.length == 0) {
            locations = new String[]{DEFAULT_LOCATION};
        }
        return migrate(dataSource, log, locations);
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
                    .baselineDescription("Adopt existing market_schema_history V" + plan.legacyVersion());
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
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COALESCE(MAX(version), 0) FROM market_schema_history");
                    ResultSet rs = ps.executeQuery()) {
                int maxVer = rs.next() ? rs.getInt(1) : 0;
                if (maxVer < 1 || maxVer > MAX_LEGACY_SCHEMA_VERSION) {
                    return new BaselinePlan(false, 0);
                }
                if (maxVer >= 2 && !tables.contains("catalog_projection")) {
                    return new BaselinePlan(false, 0);
                }
                return new BaselinePlan(true, maxVer);
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Failed to inspect MySQL schema before Flyway migration", e);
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
}
