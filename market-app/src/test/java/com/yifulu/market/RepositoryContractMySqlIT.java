package com.yifulu.market;

import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.DriverManager;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Runs the shared storage contract against MySQL V2 when a dedicated *_test database is provided. */
class RepositoryContractMySqlIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");
    private static final Map<String, String> ENGINE_ENV = Map.of(
            "LIVE_MODE", "false",
            "STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2,
            "PICKUP_SECRET", "repo-contract-mysql-v2-it-secret-0123456789abcd");

    @Test
    void mysqlStoreHonoursContract() throws Exception {
        withIsolatedV2Pool((pool, suffix) -> {
            String prefix = "rc_" + suffix;
            try (var db = RelationalEngineFactory.createUnitOfWork(pool, ENGINE_ENV)) {
                db.transact(tx -> {
                    seedMerchantParent(tx, prefix + "-owner", prefix + "-merchant");
                    seedMerchantParent(tx, prefix + "-other-owner", prefix + "-other-merchant");
                    return null;
                });
                RepositoryContract.verify(db, prefix);
            }
        });
    }

    @Test
    void mysqlFindForUpdateBlocksConcurrentWriterUntilCommit() throws Exception {
        withIsolatedV2Pool((pool, suffix) -> {
            String stockId = "rc_lock_" + suffix;
            try (var dbA = RelationalEngineFactory.createUnitOfWork(pool, ENGINE_ENV);
                    var dbB = RelationalEngineFactory.createUnitOfWork(pool, ENGINE_ENV)) {
                dbA.transact(tx -> {
                    seedMerchantParent(tx, "u-lock", "m-lock");
                    tx.save(new InventoryItem(stockId, 0, "m-lock", 10, 0, 0, true), -1);
                    return null;
                });

                var holderLocked = new CountDownLatch(1);
                var releaseHolder = new CountDownLatch(1);
                var contenderAcquired = new AtomicBoolean(false);
                ExecutorService executor = Executors.newFixedThreadPool(2);
                try {
                    Future<Void> holder = executor.submit(() -> dbA.transact(tx -> {
                        var current = tx.getForUpdate(InventoryItem.class, stockId);
                        holderLocked.countDown();
                        try {
                            assertTrue(releaseHolder.await(5, TimeUnit.SECONDS));
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            throw new IllegalStateException(e);
                        }
                        tx.save(current.reserve(4), current.version());
                        return null;
                    }));
                    assertTrue(holderLocked.await(5, TimeUnit.SECONDS));

                    Future<InventoryItem> contender = executor.submit(() -> dbB.transact(tx -> {
                        var locked = tx.getForUpdate(InventoryItem.class, stockId);
                        contenderAcquired.set(true);
                        return locked;
                    }));

                    // Under real InnoDB FOR UPDATE, contender must stay blocked while holder holds the row lock.
                    Thread.sleep(250);
                    assertFalse(
                            contenderAcquired.get(),
                            "Concurrent findForUpdate must block until the lock holder commits");

                    releaseHolder.countDown();
                    holder.get(5, TimeUnit.SECONDS);
                    InventoryItem observed = contender.get(5, TimeUnit.SECONDS);
                    assertTrue(contenderAcquired.get());
                    assertEquals(1L, observed.version());
                    assertEquals(4, observed.reserved());
                } finally {
                    releaseHolder.countDown();
                    executor.shutdownNow();
                }
            }
        });
    }

    private static void seedMerchantParent(Repository tx, String ownerId, String merchantId) {
        tx.save(new UserAccount(ownerId, 0, ownerId, "", "", Set.of(), true), -1);
        tx.save(new Merchant(
                merchantId,
                0,
                ownerId,
                "Contract Merchant",
                "ev-contract-" + merchantId,
                Set.of("GENERAL"),
                Map.of(),
                "ACTIVE",
                "contract-test",
                "payee-" + merchantId,
                false,
                SellerType.MERCHANT), -1);
    }

    @FunctionalInterface
    private interface PoolAction {
        void run(HikariDataSource pool, String suffix) throws Exception;
    }

    private static void withIsolatedV2Pool(PoolAction action) throws Exception {
        var env = System.getenv();
        String baseUrl = requireTestDatabaseUrl(env);
        Class.forName("com.mysql.cj.jdbc.Driver");
        Matcher matcher = JDBC_DB_PATTERN.matcher(baseUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseUrl);
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String schema = "yifulu_rc_" + suffix + "_test";
        String user = env.get("MYSQL_TEST_USER");
        String password = env.get("MYSQL_TEST_PASSWORD");
        String jdbcUrl = RelationalEngineFactory.ensureUtcJdbcUrl(
                matcher.group(1) + schema + (matcher.group(3) == null ? "" : matcher.group(3)));
        try (var admin = DriverManager.getConnection(baseUrl, user, password);
                var st = admin.createStatement()) {
            st.execute("CREATE DATABASE `" + schema + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            try (var pool = new HikariDataSource()) {
                pool.setJdbcUrl(jdbcUrl);
                pool.setUsername(user);
                pool.setPassword(password);
                pool.setMaximumPoolSize(6);
                MarketFlywayMigrator.migrateRelationalV2(pool, DiagnosticLogPort.NOOP, "classpath:db/migration-v2");
                action.run(pool, suffix);
            } finally {
                st.execute("DROP DATABASE IF EXISTS `" + schema + "`");
            }
        }
    }

    private static String requireTestDatabaseUrl(Map<String, String> env) {
        String url = env.get("MYSQL_TEST_URL");
        Assumptions.assumeTrue(
                "true".equals(env.get("ALLOW_TEST_DATABASE")) && url != null
                        && url.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"),
                "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL to a dedicated *_test database");
        return url;
    }
}
