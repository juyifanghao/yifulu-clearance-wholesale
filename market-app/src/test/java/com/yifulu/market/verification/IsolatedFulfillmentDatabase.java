package com.yifulu.market.verification;

import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.DriverManager;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

final class IsolatedFulfillmentDatabase {
    private static final Map<String, String> TEST_ENGINE_ENV = Map.of(
            "LIVE_MODE", "false",
            "STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2,
            "PICKUP_SECRET", "isolated-fulfillment-it-secret-0123456789abcdef");

    interface Scenario {
        void run(Fixture fixture) throws Exception;
    }

    static void verify(Scenario scenario) throws Exception {
        withSchema(pool -> {
            MarketFlywayMigrator.migrateRelationalV2(pool, DiagnosticLogPort.NOOP, "classpath:db/migration-v2");
            try (var fixture = new Fixture(RelationalEngineFactory.createUnitOfWork(pool, TEST_ENGINE_ENV))) {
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
