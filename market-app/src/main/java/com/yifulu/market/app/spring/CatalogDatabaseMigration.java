package com.yifulu.market.app.spring;

import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild;
import java.sql.SQLException;
import javax.sql.DataSource;
import com.zaxxer.hikari.HikariDataSource;

/** Standalone schema adoption and catalog backfill at an offline writer cutover. */
public final class CatalogDatabaseMigration {
    private CatalogDatabaseMigration() {
    }

    public static void main(String[] args) throws SQLException {
        if (args.length != 0)
            throw new IllegalArgumentException("Configure JDBC_URL, DB_USER and DB_PASSWORD in the environment");
        try (var pool = new HikariDataSource()) {
            pool.setJdbcUrl(System.getenv("JDBC_URL"));
            pool.setUsername(System.getenv("DB_USER"));
            pool.setPassword(System.getenv("DB_PASSWORD"));
            migrate(pool);
        }
    }

    public static void migrate(DataSource pool) throws SQLException {
        var result = MarketFlywayMigrator.migrate(pool, DiagnosticLogPort.NOOP, "classpath:db/migration");
        var check = CatalogProjectionRebuild.run(pool, false);
        System.out.println("migrationsExecuted=" + result.migrationsExecuted + " " + check);
        if (!check.clean()) {
            CatalogProjectionRebuild.run(pool, true);
            var verified = CatalogProjectionRebuild.run(pool, false);
            System.out.println("afterRebuild=" + verified);
            if (!verified.clean())
                throw new IllegalStateException("Catalog changed during cutover verification");
        }
    }
}
