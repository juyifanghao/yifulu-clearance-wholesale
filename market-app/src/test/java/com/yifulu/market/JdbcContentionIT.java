package com.yifulu.market;

import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.types.BusinessException;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.SQLException;
import java.sql.SQLTransientConnectionException;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class JdbcContentionIT {
    @Test
    void deadlockReplaysVictimButLockTimeoutRollsBackMarkerAndPoolTimeoutRunsNoWork() throws Exception {
        String url = System.getenv("MYSQL_TEST_URL");
        assertEquals("true", System.getenv("ALLOW_TEST_DATABASE"));
        assertTrue(url != null && url.matches("jdbc:mysql://[^/]+/[A-Za-z0-9_]+_test(?:\\?.*)?"));
        String firstId = UUID.randomUUID().toString();
        String secondId = UUID.randomUUID().toString();
        try (var pool = new HikariDataSource()) {
            pool.setJdbcUrl(url);
            pool.setUsername(System.getenv("MYSQL_TEST_USER"));
            pool.setPassword(System.getenv("MYSQL_TEST_PASSWORD"));
            pool.setMaximumPoolSize(2);
            pool.setConnectionTimeout(500);
            pool.setConnectionInitSql("SET SESSION innodb_lock_wait_timeout=1");
            var db = new JdbcUnitOfWork(pool, new RecordJsonCodec());
            db.transact(tx -> {
                tx.save(new Session(firstId, 0, "owner", Instant.EPOCH, false), -1);
                tx.save(new Session(secondId, 0, "owner", Instant.EPOCH, false), -1);
                return null;
            });
            var barrier = new CyclicBarrier(2);
            var workers = Executors.newFixedThreadPool(2);
            try {
                var left = workers.submit(() -> lockBoth(db, firstId, secondId, barrier));
                var right = workers.submit(() -> lockBoth(db, secondId, firstId, barrier));
                assertEquals(3, left.get(15, TimeUnit.SECONDS) + right.get(15, TimeUnit.SECONDS));
            } finally {
                workers.shutdownNow();
            }
            db.readOnly(tx -> {
                assertEquals(firstId, tx.claimOwner("db04-winner", firstId).orElseThrow());
                assertEquals(secondId, tx.claimOwner("db04-winner", secondId).orElseThrow());
                return null;
            });
            try (var blocker = pool.getConnection()) {
                blocker.setAutoCommit(false);
                try (var lock = blocker.prepareStatement(
                        "SELECT aggregate_id FROM aggregate_snapshot WHERE aggregate_type='Session' AND aggregate_id=? FOR UPDATE")) {
                    lock.setString(1, firstId);
                    try (var rows = lock.executeQuery()) {
                        assertTrue(rows.next());
                    }
                }
                var attempts = new AtomicInteger();
                var timeout = assertThrows(BusinessException.class, () -> db.transact(tx -> {
                    attempts.incrementAndGet();
                    tx.claim("db04-timeout", firstId, firstId);
                    return tx.getForUpdate(Session.class, firstId);
                }));
                assertEquals("DATABASE_RETRYABLE_CONFLICT", timeout.code());
                assertEquals(1205, assertInstanceOf(SQLException.class, timeout.getCause()).getErrorCode());
                assertEquals(1, attempts.get());
                blocker.rollback();
                try (var secondLease = pool.getConnection()) {
                    assertFalse(db.healthy());
                    var exhausted = assertThrows(IllegalStateException.class,
                            () -> db.transact(tx -> fail("pool exhaustion must precede the callback")));
                    assertInstanceOf(SQLTransientConnectionException.class, exhausted.getCause());
                }
            }
            assertTrue(db.healthy());
            assertTrue(db.readOnly(tx -> tx.claimOwner("db04-timeout", firstId)).isEmpty());
        }
    }

    private static int lockBoth(JdbcUnitOfWork db, String first, String second, CyclicBarrier barrier) {
        var calls = new AtomicInteger();
        db.transact(tx -> {
            tx.getForUpdate(Session.class, first);
            if (calls.incrementAndGet() == 1) {
                try {
                    barrier.await(10, TimeUnit.SECONDS);
                } catch (Exception e) {
                    throw new AssertionError("Both first locks must be held before requesting the second", e);
                }
            }
            tx.getForUpdate(Session.class, second);
            tx.claim("db04-winner", first, first);
            return null;
        });
        return calls.get();
    }
}
