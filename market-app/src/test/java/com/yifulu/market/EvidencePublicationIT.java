package com.yifulu.market;

import com.yifulu.market.cases.AuthorizationCases;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.operations.Records.AuditEntry;
import com.yifulu.market.domain.operations.Records.CommandReceipt;
import com.yifulu.market.domain.operations.Records.Evidence;
import com.yifulu.market.domain.shared.Actor;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import com.yifulu.market.types.BusinessException;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Clock;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.*;

class EvidencePublicationIT {
    private static final String KEY = "publication-contract";
    private static final String PASSWORD = "OnlyForPublicationTests123!";
    private static final String COMMAND = "UploadEvidence";
    private static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
    private final RecordJsonCodec codec = new RecordJsonCodec();
    private final SecurityAdapter security = new SecurityAdapter("publication-it-only-synthetic-credential-2026");
    @TempDir
    Path files;
    private String schema;
    private Connection admin;
    private JdbcUnitOfWork.ConnectionFactory connections;
    private JdbcUnitOfWork observer;
    private EvidenceCases uploads;
    private IdentityCases identity;
    private Actor actor;

    @BeforeEach
    void createIsolatedSchema() throws Exception {
        String url = System.getenv("MYSQL_TEST_URL");
        assertEquals("true", System.getenv("ALLOW_TEST_DATABASE"));
        var parts = Pattern.compile("^(jdbc:mysql://[^/]+/)([A-Za-z0-9_]+_test)(\\?.*)?$")
                .matcher(url == null ? "" : url);
        assertTrue(parts.matches(), "MYSQL_TEST_URL must point to an isolated *_test database");
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        String name = "evidence_" + UUID.randomUUID().toString().replace("-", "") + "_test";
        admin = DriverManager.getConnection(url, user, password);
        try (var statement = admin.createStatement()) {
            statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
        }
        schema = name;
        String testUrl = parts.group(1) + name + (parts.group(3) == null ? "" : parts.group(3));
        Flyway.configure().dataSource(testUrl, user, password).locations("classpath:db/migration").load().migrate();
        connections = () -> DriverManager.getConnection(testUrl, user, password);
        observer = new JdbcUnitOfWork(connections, codec);
        var support = support(observer);
        identity = new IdentityCases(support, null, new AuthorizationCases(support));
        actor = new Actor(identity.register("publication_user", PASSWORD).userId());
        uploads = uploader(connections);
    }

    @AfterEach
    void dropIsolatedSchema() throws SQLException {
        if (admin != null) {
            try (var connection = admin; var statement = connection.createStatement()) {
                if (schema != null)
                    statement.execute("DROP DATABASE " + schema);
            }
        }
    }

    private CaseSupport support(JdbcUnitOfWork db) {
        return new CaseSupport(db, codec, security, Clock.systemUTC(), Settings.local());
    }

    private EvidenceCases uploader(JdbcUnitOfWork.ConnectionFactory factory) {
        return new EvidenceCases(support(new JdbcUnitOfWork(factory, codec)), new LocalBlobStore(files));
    }

    private static Commands.EvidenceUpload image(String purpose) {
        return new Commands.EvidenceUpload("image/png", Base64.getEncoder().encodeToString(PNG), purpose);
    }

    // An independent connection observes committed rows even when the uploader cannot reconnect.
    private record Rows(List<Evidence> evidence, List<CommandReceipt> receipts, List<AuditEntry> audit) {}

    private Rows committed() {
        var all = Repository.Query.all();
        return observer.readOnly(tx -> new Rows(tx.query(Evidence.class, all),
                tx.query(CommandReceipt.class, all).stream().filter(r -> COMMAND.equals(r.command())).toList(),
                tx.query(AuditEntry.class, all).stream().filter(a -> COMMAND.equals(a.command())).toList()));
    }

    private List<Path> storedFiles() throws Exception {
        try (var entries = Files.walk(files)) {
            return entries.filter(Files::isRegularFile).toList();
        }
    }

    private Rows assertPublished(Evidence result, String purpose) throws Exception {
        Rows rows = committed();
        assertEquals(List.of(result), rows.evidence());
        assertEquals(actor.userId(), result.ownerId());
        assertEquals(purpose, result.purpose());
        assertEquals("image/png", result.mediaType());
        assertEquals(PNG.length, result.sizeBytes());
        assertEquals(security.hashBytes(PNG), result.sha256());
        assertEquals(1, rows.receipts().size());
        var receipt = rows.receipts().get(0);
        assertEquals(security.hash(actor.userId() + "\n" + COMMAND + "\n" + KEY), receipt.id());
        assertEquals(actor.userId(), receipt.ownerId());
        assertEquals("Evidence", receipt.resultType());
        assertEquals(result, codec.decodeSnapshot(receipt.resultJson(), Evidence.class));
        assertEquals(1, rows.audit().size());
        var audit = rows.audit().get(0);
        assertEquals("Evidence", audit.targetType());
        assertEquals(result.id(), audit.targetId());
        assertEquals(actor.userId(), audit.ownerId());
        assertEquals(security.hash(KEY), audit.requestKey());
        assertEquals(List.of(files.resolve(result.storageKey())), storedFiles(), "Unexpected private evidence files");
        assertArrayEquals(PNG, uploads.readBlob(result));
        return rows;
    }

    @Test
    void committedFileSurvivesLostAcknowledgementAndUnavailableReadback() throws Exception {
        var fault = new CommitFault(Failure.LOST_ACK);
        var command = image("PAYMENT");
        assertThrows(RuntimeException.class, () -> uploader(fault).upload(actor, KEY, command));
        assertTrue(fault.fired.get(), "The Evidence transaction must have actually committed");
        // A corrected implementation may conservatively retain the file without any recovery query.
        assertThrows(SQLException.class, fault::open);
        var rows = committed();
        assertEquals(1, rows.evidence().size());
        var original = rows.evidence().get(0);
        assertPublished(original, "PAYMENT");
        assertEquals(original, uploads.upload(actor, KEY, command));
        assertEquals(rows, assertPublished(original, "PAYMENT"), "Replay must preserve the original audit and receipt");
    }

    @Test
    void deadlockRetriesEvidenceTransactionOnceWithoutOrphanOrDuplicateAudit() throws Exception {
        var fault = new CommitFault(Failure.DEADLOCK);
        var result = uploader(fault).upload(actor, KEY, image("PAYMENT"));
        assertTrue(fault.fired.get());
        assertEquals(2, fault.publicationAttempts.get());
        assertPublished(result, "PAYMENT");
        assertEquals(fault.firstEvidenceId, result.id(), "Transaction retry changed the published evidence ID");
    }

    @Test
    void definiteRollbackRemovesThePublishedFile() throws Exception {
        var fault = new CommitFault(Failure.ROLLBACK);
        assertThrows(RuntimeException.class, () -> uploader(fault).upload(actor, KEY, image("PAYMENT")));
        assertTrue(fault.fired.get(), "The rejected transaction reached its commit boundary");
        assertEquals(new Rows(List.of(), List.of(), List.of()), committed());
        assertEquals(List.of(), storedFiles(), "An unambiguously rolled back upload left private bytes behind");
    }

    @Test
    void simultaneousIdenticalUploadsConvergeOnOneOriginalPublication() throws Exception {
        var ready = new CountDownLatch(2);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var command = image("PAYMENT");
            java.util.concurrent.Callable<Evidence> send = () -> {
                var client = uploader(connections);
                ready.countDown();
                assertTrue(ready.await(10, TimeUnit.SECONDS));
                return client.upload(actor, KEY, command);
            };
            var first = pool.submit(send);
            var second = pool.submit(send);
            var result = first.get(20, TimeUnit.SECONDS);
            assertEquals(result, second.get(20, TimeUnit.SECONDS));
            assertPublished(result, "PAYMENT");
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(20, TimeUnit.SECONDS));
        }
    }

    @Test
    void conflictingPayloadCannotReplaceFileOrAudit() throws Exception {
        var original = uploads.upload(actor, KEY, image("PAYMENT"));
        var rows = assertPublished(original, "PAYMENT");
        // Same purpose and media type, different synthetic one-pixel image.
        var conflict = new Commands.EvidenceUpload("image/png",
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4d9sFAAT4Ah4PGRg8AAAAAElFTkSuQmCC",
                "PAYMENT");
        assertEquals("IDEMPOTENCY_CONFLICT",
                assertThrows(BusinessException.class, () -> uploads.upload(actor, KEY, conflict)).code());
        assertEquals(rows, assertPublished(original, "PAYMENT"));
    }

    @Test
    void revokedFinancePermissionRejectsInvoiceReplay() throws Exception {
        var administrator = grantFinance();
        var invoice = image("INVOICE");
        var original = uploads.upload(actor, KEY, invoice);
        var rows = assertPublished(original, "INVOICE");
        identity.grant(administrator, "revoke-finance", new Commands.RoleChange(actor.userId(), Set.of()));
        assertEquals("FORBIDDEN",
                assertThrows(BusinessException.class, () -> uploads.upload(actor, KEY, invoice)).code());
        assertEquals(rows, assertPublished(original, "INVOICE"));
    }

    @Test
    void revocationBetweenFilePublicationAndFinalWritePreventsInvoiceCommit() throws Exception {
        var administrator = grantFinance();
        var revoked = new AtomicBoolean();
        var client = uploader(() -> {
            // Commit a separate actor's role change before opening the final upload transaction.
            try (var entries = Files.walk(files)) {
                var published = entries.filter(Files::isRegularFile).findFirst();
                if (published.isPresent() && revoked.compareAndSet(false, true)) {
                    assertArrayEquals(PNG, Files.readAllBytes(published.get()));
                    identity.grant(administrator, "revoke-finance", new Commands.RoleChange(actor.userId(), Set.of()));
                }
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
            return connections.open();
        });
        var denied = assertThrows(BusinessException.class, () -> client.upload(actor, KEY, image("INVOICE")));
        assertTrue(revoked.get(), "The permission change must commit before the final write");
        assertEquals("FORBIDDEN", denied.code());
        assertEquals(new Rows(List.of(), List.of(), List.of()), committed());
        assertEquals(List.of(), storedFiles());
    }

    private Actor grantFinance() {
        var administrator = new Actor(identity.bootstrap("publication_admin", PASSWORD).id());
        identity.grant(administrator, "grant-finance", new Commands.RoleChange(actor.userId(), Set.of("FINANCE")));
        return administrator;
    }

    private enum Failure {
        LOST_ACK, DEADLOCK, ROLLBACK
    }

    private final class CommitFault implements JdbcUnitOfWork.ConnectionFactory {
        private final Failure failure;
        private final AtomicBoolean fired = new AtomicBoolean();
        private final AtomicInteger publicationAttempts = new AtomicInteger();
        private String firstEvidenceId;

        CommitFault(Failure failure) {
            this.failure = failure;
        }

        @Override
        public Connection open() throws SQLException {
            if (failure == Failure.LOST_ACK && fired.get())
                throw new SQLException("Synthetic readback outage", "08006");
            var physical = connections.open();
            return (Connection) Proxy.newProxyInstance(Connection.class.getClassLoader(),
                    new Class<?>[]{Connection.class},
                    (proxy, method, args) -> {
                        // Each fault test starts with zero Evidence rows. Inspect this physical transaction's
                        // uncommitted view, so preflight transactions cannot consume the fault.
                        String evidenceId = method.getName().equals("commit")
                                ? evidenceIdInTransaction(physical)
                                : null;
                        if (evidenceId != null) {
                            publicationAttempts.incrementAndGet();
                            if (fired.compareAndSet(false, true)) {
                                firstEvidenceId = evidenceId;
                                assertEquals(1, storedFiles().size(),
                                        "Expected a complete file at the commit boundary");
                                if (failure == Failure.LOST_ACK) {
                                    physical.commit();
                                    throw new SQLException("Synthetic lost commit acknowledgement", "08006");
                                }
                                physical.rollback();
                                if (failure == Failure.DEADLOCK)
                                    throw new SQLException("Synthetic deadlock victim", "40001", 1213);
                                throw new SQLException("Synthetic explicit rollback", "40000");
                            }
                        }
                        try {
                            return method.invoke(physical, args);
                        } catch (InvocationTargetException e) {
                            throw e.getCause();
                        }
                    });
        }

        private String evidenceIdInTransaction(Connection connection) throws SQLException {
            try (var stmt = connection.prepareStatement(
                    "SELECT aggregate_id FROM aggregate_snapshot WHERE aggregate_type='Evidence' LIMIT 1");
                    var rows = stmt.executeQuery()) {
                return rows.next() ? rows.getString(1) : null;
            }
        }
    }
}
