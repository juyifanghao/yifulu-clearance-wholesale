package com.yifulu.market.app.spring;

import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.flywaydb.core.api.output.MigrateResult;

/**
 * MySQL 关系型 V2 Flyway 迁移托管器：仅执行 {@code db/migration-v2} 迁移脚本。
 */
public final class MarketFlywayMigrator {
    private static final String V2_DEFAULT_LOCATION = "classpath:db/migration-v2";

    private MarketFlywayMigrator() {
    }

    public static MigrateResult migrateIfEnabled(DataSource dataSource, Map<String, String> env,
            DiagnosticLogPort log) {
        if (!Boolean.parseBoolean(env.getOrDefault("FLYWAY_ENABLED", "true"))) {
            log.info("db.flyway.skipped", Map.of("reason", "FLYWAY_ENABLED=false"));
            return null;
        }
        String backend = env.getOrDefault("STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2);
        if (!RelationalEngineFactory.STORE_BACKEND_MYSQL_V2.equals(backend)) {
            throw new IllegalArgumentException(
                    "Unsupported STORE_BACKEND: " + backend + " (only mysql-v2 is supported)");
        }
        String defaultLocation = resolveDefaultV2Location();
        String rawLocations = env.getOrDefault("FLYWAY_LOCATIONS", defaultLocation);
        String[] locations = Arrays.stream(rawLocations.split(","))
                .map(String::strip)
                .filter(s -> !s.isEmpty())
                .toArray(String[]::new);
        if (locations.length == 0) {
            locations = new String[]{defaultLocation};
        }
        return migrateRelationalV2(dataSource, log, locations);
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

    /** 关系型 V2 专用迁移路径：仅执行 db/migration-v2 迁移脚本。 */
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
}
