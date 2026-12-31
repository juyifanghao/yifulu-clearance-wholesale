package com.yifulu.market;
import com.yifulu.market.api.dto.identity.RoleBindingChangeRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.operations.EvidenceCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.identity.model.valobj.Role;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import com.yifulu.market.types.BusinessException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Clock;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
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
    private final StrictJacksonJsonCodec codec = new StrictJacksonJsonCodec();
    private final SecurityAdapter security = new SecurityAdapter("publication-it-only-synthetic-credential-2026");
    @TempDir
    Path files;
    private static String schema;
    private static String testUrl;
    private static String dbUser;
    private static String dbPassword;
    private static Connection admin;
    private static List<String> userTables;
    private static final Map<String, String> V2_ENGINE_ENV = Map.of(
            "LIVE_MODE", "false",
            "STORE_BACKEND", RelationalEngineFactory.STORE_BACKEND_MYSQL_V2,
            "PICKUP_SECRET", "publication-it-only-synthetic-credential-2026");

    @FunctionalInterface
    private interface ConnectionFactory {
        Connection open() throws SQLException;
    }

    private ConnectionFactory connections;
    private CatalogUnitOfWork observer;
    private EvidenceCases uploads;
    private IdentityCases identity;
    private Actor actor;

    @BeforeAll
    static void createIsolatedSchemaOnce() throws Exception {
        String url = System.getenv("MYSQL_TEST_URL");
        assertEquals("true", System.getenv("ALLOW_TEST_DATABASE"));
        var parts = Pattern.compile("^(jdbc:mysql://[^/]+/)([A-Za-z0-9_]+_test)(\\?.*)?$")
                .matcher(url == null ? "" : url);
        assertTrue(parts.matches(), "MYSQL_TEST_URL must point to an isolated *_test database");
        dbUser = System.getenv("MYSQL_TEST_USER");
        dbPassword = System.getenv("MYSQL_TEST_PASSWORD");
        String name = "evidence_" + UUID.randomUUID().toString().replace("-", "") + "_test";
        admin = DriverManager.getConnection(url, dbUser, dbPassword);
        try (var statement = admin.createStatement()) {
            statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
        }
        schema = name;
        testUrl = RelationalEngineFactory.ensureUtcJdbcUrl(
                parts.group(1) + name + (parts.group(3) == null ? "" : parts.group(3)));
        Flyway.configure().dataSource(testUrl, dbUser, dbPassword).locations("classpath:db/migration-v2").load()
                .migrate();
        List<String> tables = new java.util.ArrayList<>();
        try (var conn = DriverManager.getConnection(testUrl, dbUser, dbPassword);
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
        userTables = List.copyOf(tables);
    }

    @BeforeEach
    void resetIsolatedSchema() throws Exception {
        try (var conn = DriverManager.getConnection(testUrl, dbUser, dbPassword);
                var statement = conn.createStatement()) {
            statement.execute("SET FOREIGN_KEY_CHECKS = 0");
            try {
                for (String table : userTables) {
                    statement.execute("TRUNCATE TABLE `" + table + "`");
                }
            } finally {
                statement.execute("SET FOREIGN_KEY_CHECKS = 1");
            }
        }
        connections = () -> DriverManager.getConnection(testUrl, dbUser, dbPassword);
        observer = openUow(connections);
        var support = support(observer);
        identity = new IdentityCases(support, null, new AuthorizationCases(support));
        actor = new Actor(identity.register("publication_user", PASSWORD).userId());
        uploads = uploader(connections);
    }

    @AfterAll
    static void dropIsolatedSchema() throws SQLException {
        try {
            if (admin != null) {
                try (var connection = admin; var statement = connection.createStatement()) {
                    if (schema != null) {
                        statement.execute("DROP DATABASE IF EXISTS " + schema);
                    }
                }
            }
        } finally {
            admin = null;
            schema = null;
            testUrl = null;
            userTables = null;
        }
    }

    private static CatalogUnitOfWork openUow(ConnectionFactory factory) {
        DataSource ds = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "equals" -> proxy == args[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "toString" -> "EvidencePublicationTestDataSource";
                            default -> throw new UnsupportedOperationException(method.getName());
                        };
                    }
                    if ("getConnection".equals(method.getName())) {
                        return factory.open();
                    }
                    throw new UnsupportedOperationException("DataSource." + method.getName());
                });
        return RelationalEngineFactory.createUnitOfWork(ds, V2_ENGINE_ENV);
    }

    private CaseSupport support(CatalogUnitOfWork db) {
        return new CaseSupport(db, codec, security, Clock.tickMillis(ZoneOffset.UTC), Settings.local());
    }

    private EvidenceCases uploader(ConnectionFactory factory) {
        return new EvidenceCases(support(openUow(factory)), new LocalBlobStore(files));
    }

    private static EvidenceUploadRequestDTO paymentImage() {
        return new EvidenceUploadRequestDTO("image/png", Base64.getEncoder().encodeToString(PNG), "PAYMENT");
    }

    private static EvidenceUploadRequestDTO invoicePdf() {
        byte[] contents = "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
                .getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        return new EvidenceUploadRequestDTO("application/pdf", Base64.getEncoder().encodeToString(contents),
                "INVOICE");
    }

    private static EvidenceUploadRequestDTO otherPaymentImage() {
        return new EvidenceUploadRequestDTO("image/png",
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4d9sFAAT4Ah4PGRg8AAAAAElFTkSuQmCC",
                "PAYMENT");
    }

    // An independent connection observes committed rows even when the uploader cannot reconnect.
    private record Rows(List<Evidence> evidence, List<CommandReceipt> receipts, List<AuditEntry> audit) {}

    private Rows committed() {
        var all = Repository.Query.all();
        var stores = (InfraStoreProvider) observer;
        List<String> evidenceIds = new java.util.ArrayList<>();
        try (var conn = connections.open();
                var st = conn.createStatement();
                var rs = st.executeQuery("SELECT id FROM evidence ORDER BY created_at ASC, id ASC")) {
            while (rs.next()) {
                evidenceIds.add(rs.getString(1));
            }
        } catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
        return observer.readOnly(tx -> new Rows(
                evidenceIds.stream().map(id -> stores.evidenceStore().getById(id)).toList(),
                tx.query(CommandReceipt.class, all).stream().filter(r -> COMMAND.equals(r.command())).toList(),
                stores.auditLogStore().listKeyset(null, null, 200).items().stream()
                        .filter(a -> COMMAND.equals(a.command())).toList()));
    }

    private List<Path> storedFiles() throws Exception {
        try (var entries = Files.walk(files)) {
            return entries.filter(Files::isRegularFile).toList();
        }
    }

    private Rows assertPublished(Evidence result, EvidenceUploadRequestDTO request) throws Exception {
        byte[] expectedBytes = Base64.getDecoder().decode(request.base64());
        Rows rows = committed();
        assertEquals(List.of(result), rows.evidence());
        assertEquals(actor.userId(), result.ownerId());
        assertEquals(request.purpose(), result.purpose());
        assertEquals(request.mediaType(), result.mediaType());
        assertEquals(expectedBytes.length, result.sizeBytes());
        assertEquals(security.hashBytes(expectedBytes), result.sha256());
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
        assertArrayEquals(expectedBytes, uploads.readBlob(result));
        return rows;
    }

    @Test
    void committedFileSurvivesLostAcknowledgementAndUnavailableReadback() throws Exception {
        var fault = new CommitFault(Failure.LOST_ACK);
        var command = paymentImage();
        var unknown = assertThrows(IllegalStateException.class, () -> uploader(fault).upload(actor, KEY, command));
        assertEquals("数据库事务提交结果不确定", unknown.getMessage());
        assertEquals("08006", findSqlCause(unknown).getSQLState());
        assertEquals(1, fault.publicationAttempts.get());
        assertTrue(fault.fired.get(), "The Evidence transaction must have actually committed");
        // A corrected implementation may conservatively retain the file without any recovery query.
        assertThrows(SQLException.class, fault::open);
        var rows = committed();
        assertEquals(1, rows.evidence().size());
        var original = rows.evidence().get(0);
        assertPublished(original, paymentImage());
        assertEquals(original, uploads.upload(actor, KEY, command));
        assertEquals(rows, assertPublished(original, paymentImage()),
                "Replay must preserve the original audit and receipt");
    }

    @Test
    void deadlockRetriesEvidenceTransactionOnceWithoutOrphanOrDuplicateAudit() throws Exception {
        var fault = new CommitFault(Failure.DEADLOCK);
        var result = uploader(fault).upload(actor, KEY, paymentImage());
        assertTrue(fault.fired.get());
        assertEquals(2, fault.publicationAttempts.get());
        assertPublished(result, paymentImage());
        assertEquals(fault.firstEvidenceId, result.id(), "Transaction retry changed the published evidence ID");
    }

    @Test
    void definiteRollbackRemovesThePublishedFile() throws Exception {
        var fault = new CommitFault(Failure.ROLLBACK);
        assertThrows(RuntimeException.class, () -> uploader(fault).upload(actor, KEY, paymentImage()));
        assertTrue(fault.fired.get(), "The rejected transaction reached its commit boundary");
        assertEquals(new Rows(List.of(), List.of(), List.of()), committed());
        assertEquals(List.of(), storedFiles(), "An unambiguously rolled back upload left private bytes behind");
    }

    @Test
    void simultaneousIdenticalUploadsConvergeOnOneOriginalPublication() throws Exception {
        assertPublicationRace(paymentImage(), false);
    }

    @Test
    void simultaneousConflictingUploadsKeepOnlyTheWinnerAndItsOriginalAudit() throws Exception {
        assertPublicationRace(otherPaymentImage(), true);
    }

    // The two uploads have already missed the receipt and published distinct complete files.
    // Let one transaction commit, then resume the other in the final replay/conflict branch.
    private void assertPublicationRace(EvidenceUploadRequestDTO secondCommand, boolean conflict) throws Exception {
        var winner = new PublishedFileGate();
        var loser = new PublishedFileGate();
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() -> winner.client().upload(actor, KEY, paymentImage()));
            var second = pool.submit(() -> loser.client().upload(actor, KEY, secondCommand));
            Path winningPath = winner.awaitFile();
            Path losingPath = loser.awaitFile();
            assertNotEquals(winningPath, losingPath);
            assertEquals(Set.of(winningPath, losingPath), Set.copyOf(storedFiles()));
            assertArrayEquals(PNG, Files.readAllBytes(winningPath));
            assertArrayEquals(Base64.getDecoder().decode(secondCommand.base64()), Files.readAllBytes(losingPath));
            assertEquals(new Rows(List.of(), List.of(), List.of()), committed());

            winner.resume.countDown();
            var result = first.get(20, TimeUnit.SECONDS);
            assertEquals(winningPath, files.resolve(result.storageKey()));
            var original = committed();
            loser.resume.countDown();
            if (conflict) {
                var denied = assertThrows(ExecutionException.class, () -> second.get(20, TimeUnit.SECONDS));
                assertEquals("IDEMPOTENCY_CONFLICT",
                        assertInstanceOf(BusinessException.class, denied.getCause()).code());
            } else {
                assertEquals(result, second.get(20, TimeUnit.SECONDS));
            }
            assertEquals(original, assertPublished(result, paymentImage()));
            assertFalse(Files.exists(losingPath));
        } finally {
            winner.resume.countDown();
            loser.resume.countDown();
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(20, TimeUnit.SECONDS));
        }
    }

    private final class PublishedFileGate implements ObjectStorageAccessPort {
        private final LocalBlobStore delegate = new LocalBlobStore(files);
        private final CountDownLatch published = new CountDownLatch(1);
        private final CountDownLatch resume = new CountDownLatch(1);
        private String storageKey;

        EvidenceCases client() {
            return new EvidenceCases(support(openUow(connections)), this);
        }

        Path awaitFile() throws InterruptedException {
            assertTrue(published.await(20, TimeUnit.SECONDS), "Upload did not reach file publication");
            return files.resolve(storageKey);
        }

        @Override
        public String putObject(StorageVisibility visibility, String logicalKey, byte[] bytes, String contentType) {
            storageKey = delegate.putObject(visibility, logicalKey, bytes, contentType);
            published.countDown();
            try {
                assertTrue(resume.await(30, TimeUnit.SECONDS), "Final upload transaction was never released");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AssertionError("Interrupted after file publication", e);
            }
            return storageKey;
        }

        @Override
        public byte[] getObject(StorageVisibility visibility, String objectKey) {
            return delegate.getObject(visibility, objectKey);
        }

        @Override
        public void deleteObjectIfExists(StorageVisibility visibility, String objectKey) {
            delegate.deleteObjectIfExists(visibility, objectKey);
        }

        @Override
        public PresignedDownloadUrl presignDownload(
                StorageVisibility visibility, String objectKey, java.time.Duration ttl) {
            return delegate.presignDownload(visibility, objectKey, ttl);
        }

        @Override
        public PublicMediaUrl buildPublicMediaUrl(StorageVisibility visibility, String objectKey, boolean webp) {
            return delegate.buildPublicMediaUrl(visibility, objectKey, webp);
        }

        @Override
        public boolean supportsExternalUrlDelivery() {
            return false;
        }

        @Override
        public boolean healthy() {
            return delegate.healthy();
        }
    }

    @Test
    void conflictingPayloadCannotReplaceFileOrAudit() throws Exception {
        var original = uploads.upload(actor, KEY, paymentImage());
        var rows = assertPublished(original, paymentImage());
        // Same purpose and media type, different synthetic one-pixel image.
        var conflict = otherPaymentImage();
        assertEquals("IDEMPOTENCY_CONFLICT",
                assertThrows(BusinessException.class, () -> uploads.upload(actor, KEY, conflict)).code());
        assertEquals(rows, assertPublished(original, paymentImage()));
    }

    @Test
    void revokedFinancePermissionRejectsInvoiceReplay() throws Exception {
        var administrator = grantFinance();
        var invoice = invoicePdf();
        var original = uploads.upload(actor, KEY, invoice);
        var rows = assertPublished(original, invoice);
        identity.grant(administrator, "revoke-finance", new RoleChangeRequestDTO(actor.userId(), Set.of()));
        assertEquals("FORBIDDEN",
                assertThrows(BusinessException.class, () -> uploads.upload(actor, KEY, invoice)).code());
        assertEquals(rows, assertPublished(original, invoice));
    }

    @Test
    void customRoleRevokedAfterPublicationPreventsFinalInvoiceWrite() throws Exception {
        var grant = grantCustomInvoiceRole();
        assertRevocationBeforeFinalWrite(
                () -> revokeInvoicePermission(new AuthorizationCases(support(observer)), grant));
    }

    @Test
    void revocationBetweenFilePublicationAndFinalWritePreventsInvoiceCommit() throws Exception {
        var administrator = grantFinance();
        assertRevocationBeforeFinalWrite(() -> identity.grant(administrator, "revoke-finance",
                new RoleChangeRequestDTO(actor.userId(), Set.of())));
    }

    private void assertRevocationBeforeFinalWrite(Runnable revoke) throws Exception {
        var gate = new PublishedFileGate();
        var pool = Executors.newSingleThreadExecutor();
        try {
            var invoice = invoicePdf();
            var upload = pool.submit(() -> gate.client().upload(actor, KEY, invoice));
            assertArrayEquals(Base64.getDecoder().decode(invoice.base64()), Files.readAllBytes(gate.awaitFile()));
            revoke.run();
            gate.resume.countDown();
            var denied = assertThrows(ExecutionException.class, () -> upload.get(20, TimeUnit.SECONDS));
            assertEquals("FORBIDDEN", assertInstanceOf(BusinessException.class, denied.getCause()).code());
            assertEquals(new Rows(List.of(), List.of(), List.of()), committed());
            assertEquals(List.of(), storedFiles());
        } finally {
            gate.resume.countDown();
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(20, TimeUnit.SECONDS));
        }
    }

    @Test
    void customRoleEditWaitsForAuthorizedInvoiceCommitThenRejectsReplay() throws Exception {
        var grant = grantCustomInvoiceRole();
        var beforeCommit = new CountDownLatch(1);
        var allowCommit = new CountDownLatch(1);
        var client = uploader(() -> atEvidenceCommit(connections.open(), (physical, evidenceId) -> {
            beforeCommit.countDown();
            assertTrue(allowCommit.await(30, TimeUnit.SECONDS), "Invoice commit gate timed out");
        }));
        ConnectionFactory editConnections = () -> {
            var physical = connections.open();
            try (var stmt = physical.createStatement()) {
                stmt.execute("SET SESSION innodb_lock_wait_timeout=2");
                return physical;
            } catch (SQLException | RuntimeException | Error e) {
                physical.close();
                throw e;
            }
        };
        var editor = new AuthorizationCases(support(openUow(editConnections)));
        var pool = Executors.newSingleThreadExecutor();
        try {
            var invoice = invoicePdf();
            var upload = pool.submit(() -> client.upload(actor, KEY, invoice));
            assertTrue(beforeCommit.await(20, TimeUnit.SECONDS), "Invoice write did not reach commit");
            // The real role UPDATE must encounter the upload's lock. MySQL 1205 is positive evidence
            // of contention, independent of JVM scheduling or server lock-monitor configuration.
            var blocked = assertThrows(BusinessException.class, () -> revokeInvoicePermission(editor, grant),
                    "Custom role revocation committed before the final invoice transaction released its lock");
            assertEquals("DATABASE_RETRYABLE_CONFLICT", blocked.code());
            assertEquals(1205, assertInstanceOf(SQLException.class, blocked.getCause()).getErrorCode());
            allowCommit.countDown();
            var original = upload.get(20, TimeUnit.SECONDS);
            revokeInvoicePermission(editor, grant);
            var persisted = assertPublished(original, invoice);
            assertEquals("FORBIDDEN",
                    assertThrows(BusinessException.class, () -> uploads.upload(actor, KEY, invoice)).code());
            assertEquals(persisted, assertPublished(original, invoice));
        } finally {
            allowCommit.countDown();
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(20, TimeUnit.SECONDS));
        }
    }

    private record InvoiceGrant(Actor administrator, Role role) {}

    private InvoiceGrant grantCustomInvoiceRole() {
        var administrator = new Actor(identity.bootstrap("publication_admin", PASSWORD).id());
        var roles = new AuthorizationCases(support(observer));
        roles.bind(administrator, "bind-finance",
                new RoleBindingChangeRequestDTO(actor.userId(), Role.FINANCE.code(), "PLATFORM", "", true));
        return new InvoiceGrant(administrator, Role.FINANCE);
    }

    private void revokeInvoicePermission(AuthorizationCases editor, InvoiceGrant grant) {
        var revoked = editor.bind(grant.administrator(), "revoke-finance-binding",
                new RoleBindingChangeRequestDTO(actor.userId(), grant.role().code(), "PLATFORM", "", false));
        assertFalse(revoked.enabled());
    }

    private Actor grantFinance() {
        var administrator = new Actor(identity.bootstrap("publication_admin", PASSWORD).id());
        identity.grant(administrator, "grant-finance",
                new RoleChangeRequestDTO(actor.userId(), Set.of("FINANCE")));
        return administrator;
    }

    private enum Failure {
        LOST_ACK, DEADLOCK, ROLLBACK
    }

    private final class CommitFault implements ConnectionFactory {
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
            return atEvidenceCommit(connections.open(), (physical, evidenceId) -> {
                publicationAttempts.incrementAndGet();
                if (!fired.compareAndSet(false, true))
                    return;
                firstEvidenceId = evidenceId;
                assertEquals(1, storedFiles().size(), "Expected a complete file at the commit boundary");
                if (failure == Failure.LOST_ACK) {
                    physical.commit();
                    throw new SQLException("Synthetic lost commit acknowledgement", "08006");
                }
                physical.rollback();
                if (failure == Failure.DEADLOCK)
                    throw new SQLException("Synthetic deadlock victim", "40001", 1213);
                throw new SQLException("Synthetic explicit rollback", "40000");
            });
        }
    }

    @FunctionalInterface
    private interface EvidenceCommitHook {
        void beforeCommit(Connection physical, String evidenceId) throws Exception;
    }

    private Connection atEvidenceCommit(Connection physical, EvidenceCommitHook hook) {
        return (Connection) Proxy.newProxyInstance(Connection.class.getClassLoader(), new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    // Hooked uploads start in an empty schema; only the final write sees its own Evidence.
                    if (method.getName().equals("commit")) {
                        String evidenceId;
                        try (var stmt = physical.prepareStatement(
                                "SELECT id FROM evidence LIMIT 1");
                                var rows = stmt.executeQuery()) {
                            evidenceId = rows.next() ? rows.getString(1) : null;
                        }
                        if (evidenceId != null)
                            hook.beforeCommit(physical, evidenceId);
                    }
                    try {
                        return method.invoke(physical, args);
                    } catch (InvocationTargetException e) {
                        throw e.getCause();
                    }
                });
    }

    private static SQLException findSqlCause(Throwable failure) {
        Throwable cursor = failure;
        while (cursor != null) {
            if (cursor instanceof SQLException sqlEx) {
                return sqlEx;
            }
            cursor = cursor.getCause();
        }
        fail("Expected SQLException in cause chain of " + failure);
        return null;
    }
}
