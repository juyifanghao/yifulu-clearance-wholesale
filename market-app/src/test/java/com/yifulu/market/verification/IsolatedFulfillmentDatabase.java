package com.yifulu.market.verification;

import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import static org.junit.jupiter.api.Assertions.*;

final class IsolatedFulfillmentDatabase {
    private static final Map<String, String> TEST_ENGINE_ENV = Map.of(
            "LIVE_MODE", "false",
            "STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2,
            "PICKUP_SECRET", "isolated-fulfillment-it-secret-0123456789abcdef");

    interface Scenario {
        void run(MarketTestWorld fixture) throws Exception;
    }

    static final class ReusableSchema implements AutoCloseable {
        private final Connection admin;
        private final String schema;
        private final HikariDataSource pool;
        private final List<String> userTables;

        private ReusableSchema(Connection admin, String schema, HikariDataSource pool, List<String> userTables) {
            this.admin = admin;
            this.schema = schema;
            this.pool = pool;
            this.userTables = userTables;
        }

        void resetAndVerify(Scenario scenario) throws Exception {
            try (var conn = pool.getConnection(); var sql = conn.createStatement()) {
                sql.execute("SET FOREIGN_KEY_CHECKS = 0");
                try {
                    for (String table : userTables) {
                        sql.execute("TRUNCATE TABLE `" + table + "`");
                    }
                } finally {
                    sql.execute("SET FOREIGN_KEY_CHECKS = 1");
                }
            }
            // Wrap pool in a non-AutoCloseable DelegatingDataSource so MarketTestWorld.close()
            // does not shut down the shared HikariDataSource between scenarios; ReusableSchema.close() owns it.
            try (var fixture = new MarketTestWorld(
                    RelationalEngineFactory.createUnitOfWork(new DelegatingDataSource(pool), TEST_ENGINE_ENV))) {
                scenario.run(fixture);
            }
        }

        @Override
        public void close() throws Exception {
            try {
                pool.close();
            } finally {
                try (admin; var sql = admin.createStatement()) {
                    sql.execute("DROP DATABASE IF EXISTS " + schema);
                }
            }
        }
    }

    static ReusableSchema openReusable() throws Exception {
        String url = System.getenv("MYSQL_TEST_URL");
        assertEquals("true", System.getenv("ALLOW_TEST_DATABASE"));
        var address = Pattern.compile("^(jdbc:mysql://[^/]+/)[^?]+_test(\\?.*)?$").matcher(url);
        assertTrue(address.matches());
        String schema = "pr04_return_" + UUID.randomUUID().toString().replace("-", "") + "_test";
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        Connection admin = DriverManager.getConnection(url, user, password);
        HikariDataSource pool = null;
        try {
            try (var sql = admin.createStatement()) {
                sql.execute("CREATE DATABASE " + schema);
            }
            pool = new HikariDataSource();
            pool.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(
                    address.group(1) + schema + (address.group(2) == null ? "" : address.group(2))));
            pool.setUsername(user);
            pool.setPassword(password);
            MarketFlywayMigrator.migrateRelationalV2(pool, DiagnosticLogPort.NOOP, "classpath:db/migration-v2");
            List<String> tables = new ArrayList<>();
            try (var conn = pool.getConnection();
                    var ps = conn.prepareStatement(
                            "SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                                    + "AND table_type = 'BASE TABLE' AND table_name <> 'flyway_schema_history'")) {
                ps.setString(1, schema);
                try (var rs = ps.executeQuery()) {
                    while (rs.next()) {
                        tables.add(rs.getString(1));
                    }
                }
            }
            assertFalse(tables.isEmpty(), "Expected migrated user tables in schema " + schema);
            return new ReusableSchema(admin, schema, pool, List.copyOf(tables));
        } catch (Throwable ex) {
            if (pool != null) {
                try {
                    pool.close();
                } catch (Throwable suppressed) {
                    ex.addSuppressed(suppressed);
                }
            }
            try (admin; var sql = admin.createStatement()) {
                sql.execute("DROP DATABASE IF EXISTS " + schema);
            } catch (Throwable suppressed) {
                ex.addSuppressed(suppressed);
            }
            throw ex;
        }
    }

    static void verify(Scenario scenario) throws Exception {
        withSchema(pool -> {
            MarketFlywayMigrator.migrateRelationalV2(pool, DiagnosticLogPort.NOOP, "classpath:db/migration-v2");
            // Wrap pool in a non-AutoCloseable DelegatingDataSource so MarketTestWorld.close()
            // does not shut down the shared HikariDataSource between scenarios; ReusableSchema.close() owns it.
            try (var fixture = new MarketTestWorld(
                    RelationalEngineFactory.createUnitOfWork(new DelegatingDataSource(pool), TEST_ENGINE_ENV))) {
                scenario.run(fixture);
            }
        });
    }

    interface SchemaScenario {
        void run(HikariDataSource pool) throws Exception;
    }

    static void withSchema(SchemaScenario scenario) throws Exception {
        String url = System.getenv("MYSQL_TEST_URL");
        assertEquals("true", System.getenv("ALLOW_TEST_DATABASE"));
        var address = Pattern.compile("^(jdbc:mysql://[^/]+/)[^?]+_test(\\?.*)?$").matcher(url);
        assertTrue(address.matches());
        String schema = "pr04_return_" + UUID.randomUUID().toString().replace("-", "") + "_test";
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        try (var admin = DriverManager.getConnection(url, user, password); var sql = admin.createStatement()) {
            sql.execute("CREATE DATABASE " + schema);
            try (var pool = new HikariDataSource()) {
                pool.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(
                        address.group(1) + schema + (address.group(2) == null ? "" : address.group(2))));
                pool.setUsername(user);
                pool.setPassword(password);
                scenario.run(pool);
            } finally {
                sql.execute("DROP DATABASE " + schema);
            }
        }
    }
}
