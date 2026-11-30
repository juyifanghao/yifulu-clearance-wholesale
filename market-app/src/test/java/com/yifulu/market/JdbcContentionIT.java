package com.yifulu.market;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.infrastructure.logging.StructuredJsonLogger;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.CommandCatalog;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.types.BusinessException;
import com.zaxxer.hikari.HikariDataSource;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Map;
import java.util.Set;
import java.sql.SQLTransientConnectionException;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.Mockito.*;

class JdbcContentionIT {
    private static HikariDataSource testPool() {
        String url = System.getenv("MYSQL_TEST_URL");
        assertEquals("true", System.getenv("ALLOW_TEST_DATABASE"));
        assertTrue(url != null && url.matches("jdbc:mysql://[^/]+/[A-Za-z0-9_]+_test(?:\\?.*)?"));
        var pool = new HikariDataSource();
        pool.setJdbcUrl(url);
        pool.setUsername(System.getenv("MYSQL_TEST_USER"));
        pool.setPassword(System.getenv("MYSQL_TEST_PASSWORD"));
        pool.setMaximumPoolSize(2);
        pool.setConnectionTimeout(500);
        pool.setConnectionInitSql("SET SESSION innodb_lock_wait_timeout=1");
        return pool;
    }

    @Test
    void deadlockReplaysVictimButLockTimeoutRollsBackMarkerAndPoolTimeoutRunsNoWork() throws Exception {
        String firstId = UUID.randomUUID().toString();
        String secondId = UUID.randomUUID().toString();
        try (var pool = testPool()) {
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

    @ParameterizedTest
    @CsvSource({"1205,HY000,1", "1213,40001,3"})
    void registrationRouteReportsOnlySafeConflictDiagnostics(int vendor, String serverState, int attempts)
            throws Exception {
        var codec = new RecordJsonCodec();
        var clock = Clock.systemUTC();
        var messages = new ArrayList<String>();
        String trigger = "db04_" + UUID.randomUUID().toString().replace("-", "");
        String login = trigger + "_private";
        String password = "PrivateRequestPass123!";
        try (var pool = testPool(); var ddl = pool.getConnection(); var statement = ddl.createStatement()) {
            // Deterministically exercise exhaustion through Connector/J and the real registration route.
            statement.execute("CREATE TRIGGER " + trigger + " BEFORE INSERT ON unique_claim FOR EACH ROW "
                    + "BEGIN IF NEW.claim_key='" + login + "' THEN SIGNAL SQLSTATE '" + serverState
                    + "' SET MYSQL_ERRNO=" + vendor + ", MESSAGE_TEXT='private-driver-text'; END IF; END");
            try {
                var leases = new AtomicInteger();
                var db = new JdbcUnitOfWork(() -> {
                    leases.incrementAndGet();
                    return pool.getConnection();
                }, codec);
                var support = new CaseSupport(db, codec, new SecurityAdapter("x".repeat(32)), clock, Settings.local(),
                        new StructuredJsonLogger(clock, messages::add));
                var router = new ApiRouter(support, new IdentityCases(support, null, null), null, null, null, null,
                        mock(CommandCatalog.class));
                String id = "db04-request";
                var response = router.handle(new Request("POST", "/api/auth/register", Map.of(),
                        Map.of("x-request-id", id), codec.encode(Map.of("login", login, "password", password)),
                        "local"));
                assertEquals(409, response.status());
                assertEquals(Map.of("requestId", id, "code", "DATABASE_RETRYABLE_CONFLICT",
                        "message", "DATABASE_RETRYABLE_CONFLICT"),
                        codec.parse(new String(response.body(), StandardCharsets.UTF_8)));
                assertEquals(attempts, leases.get());
                assertEquals(1, messages.size());
                var event = (Map<?, ?>) codec.parse(messages.get(0));
                assertEquals("WARN", event.get("level"));
                assertEquals("http.business_rejected", event.get("event"));
                assertEquals(id, event.get("requestId"));
                // Connector/J reports 40001 for both vendor codes, including a server-side HY000/1205.
                assertEquals("40001", event.get("dbSqlState"));
                assertEquals(vendor, ((Number) event.get("dbVendorCode")).intValue());
                assertEquals(attempts, ((Number) event.get("dbAttempts")).intValue());
                assertEquals(0, ((Number) event.get("dbCleanupFailures")).intValue());
                assertFalse(event.containsKey("exception"));
                for (String sensitive : new String[]{"INSERT INTO", "private-driver-text", login, password})
                    assertFalse(messages.get(0).contains(sensitive));
                assertTrue(db.readOnly(tx -> tx.claimOwner("login", login)).isEmpty());
            } finally {
                statement.execute("DROP TRIGGER " + trigger);
            }
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void receiptReadFailurePreservesLockTimeoutRollbackAndReturnErrors(boolean queryFails) throws Exception {
        var codec = new RecordJsonCodec();
        String id = UUID.randomUUID().toString();
        try (var pool = testPool(); var blocker = pool.getConnection()) {
            var db = new JdbcUnitOfWork(pool, codec);
            db.transact(tx -> {
                tx.save(new UserAccount(id, 0, id, "", "", Set.of(), true), -1);
                tx.save(new Session(id, 0, id, Instant.EPOCH, false), -1);
                return null;
            });
            blocker.setAutoCommit(false);
            try (var lock = blocker.prepareStatement("SELECT aggregate_id FROM aggregate_snapshot "
                    + "WHERE aggregate_type='Session' AND aggregate_id=? FOR UPDATE")) {
                lock.setString(1, id);
                try (var rows = lock.executeQuery()) {
                    assertTrue(rows.next());
                }
            }
            var rollbackFailure = new SQLException("write rollback");
            var closeFailure = new SQLException("write lease return");
            var receiptFailure = queryFails
                    ? new SQLException("receipt lookup conflict", "40001", 1213)
                    : new SQLTransientConnectionException("receipt lease unavailable");
            try (var physical = pool.getConnection()) {
                var write = mock(Connection.class, delegatesTo(physical));
                doAnswer(invocation -> {
                    physical.rollback();
                    throw rollbackFailure;
                }).when(write).rollback();
                doAnswer(invocation -> {
                    physical.close();
                    throw closeFailure;
                }).when(write).close();
                JdbcUnitOfWork.ConnectionFactory leases = mock(JdbcUnitOfWork.ConnectionFactory.class);
                if (queryFails) {
                    var receiptRead = mock(Connection.class);
                    when(receiptRead.prepareStatement(startsWith("SELECT"))).thenThrow(receiptFailure);
                    when(leases.open()).thenReturn(write, receiptRead);
                } else {
                    when(leases.open()).thenReturn(write).thenThrow(receiptFailure);
                }
                var support = new CaseSupport(new JdbcUnitOfWork(leases, codec), codec,
                        new SecurityAdapter("x".repeat(32)), Clock.systemUTC(), Settings.local());
                var failure = assertThrows(DatabaseRetryableConflict.class, () -> support.write(new Actor(id), "db04",
                        "key", "payload", Session.class, tx -> {
                        }, tx -> tx.getForUpdate(Session.class, id)));
                assertEquals(1205, assertInstanceOf(SQLException.class, failure.getCause()).getErrorCode());
                assertEquals(1, failure.attempts());
                assertEquals(2, failure.cleanupFailures());
                var suppressed = failure.getSuppressed();
                assertEquals(3, suppressed.length);
                assertSame(rollbackFailure, suppressed[0]);
                assertSame(closeFailure, suppressed[1]);
                assertSame(receiptFailure, suppressed[2].getCause());
                var order = inOrder(leases, write);
                order.verify(leases).open();
                order.verify(write).rollback();
                order.verify(write).close();
                order.verify(leases).open();
                verify(leases, times(2)).open();
                verify(write, never()).commit();
            } finally {
                blocker.rollback();
            }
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
