package com.yifulu.market;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Runs the shared storage contract against MySQL when a dedicated *_test database is provided. */
class RepositoryContractMySqlIT {

    @Test
    void mysqlStoreHonoursContract() throws Exception {
        var env = System.getenv();
        String url = requireTestDatabaseUrl(env);
        Class.forName("com.mysql.cj.jdbc.Driver");
        try (var db = new JdbcUnitOfWork(url, env.get("MYSQL_TEST_USER"), env.get("MYSQL_TEST_PASSWORD"),
                new RecordJsonCodec())) {
            RepositoryContract.verify(db, "rc_" + UUID.randomUUID().toString().replace("-", ""));
        }
    }

    @Test
    void mysqlFindForUpdateBlocksConcurrentWriterUntilCommit() throws Exception {
        var env = System.getenv();
        String url = requireTestDatabaseUrl(env);
        Class.forName("com.mysql.cj.jdbc.Driver");
        String stockId = "rc_lock_" + UUID.randomUUID().toString().replace("-", "");
        try (var dbA = new JdbcUnitOfWork(url, env.get("MYSQL_TEST_USER"), env.get("MYSQL_TEST_PASSWORD"),
                new RecordJsonCodec());
                var dbB = new JdbcUnitOfWork(url, env.get("MYSQL_TEST_USER"), env.get("MYSQL_TEST_PASSWORD"),
                        new RecordJsonCodec())) {
            dbA.transact(tx -> {
                tx.save(new InventoryItem(stockId, 0, "m-lock", 10, 0, 0, true), -1);
                return null;
            });

            var holderLocked = new CountDownLatch(1);
            var releaseHolder = new CountDownLatch(1);
            var contenderAcquired = new AtomicBoolean(false);
            ExecutorService pool = Executors.newFixedThreadPool(2);
            try {
                Future<Void> holder = pool.submit(() -> dbA.transact(tx -> {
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

                Future<InventoryItem> contender = pool.submit(() -> dbB.transact(tx -> {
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
                pool.shutdownNow();
            }
        }
    }

    private static String requireTestDatabaseUrl(java.util.Map<String, String> env) {
        String url = env.get("MYSQL_TEST_URL");
        Assumptions.assumeTrue(
                "true".equals(env.get("ALLOW_TEST_DATABASE")) && url != null
                        && url.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"),
                "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL to a dedicated *_test database");
        return url;
    }
}
