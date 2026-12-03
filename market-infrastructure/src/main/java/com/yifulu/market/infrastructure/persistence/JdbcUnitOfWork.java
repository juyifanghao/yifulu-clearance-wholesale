package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import com.yifulu.market.types.ErrorCode;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Objects;
import java.util.function.Function;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import javax.sql.DataSource;
/** MySQL 8 实现：聚合快照（含敏感聚合 AES-256-GCM 信封加密）+ 同步目录读投影 + 筛选索引 + 唯一认领；支持 DataSource 连接池与读写锁分离。 */
public final class JdbcUnitOfWork implements CatalogUnitOfWork {
    @FunctionalInterface
    public interface ConnectionFactory {
        Connection open() throws SQLException;
    }
    private final ConnectionFactory factory;
    private final JdbcSnapshotMapper snapshots;
    private final JdbcKeyRotation rotation;
    private final AutoCloseable closer;
    private volatile boolean catalogReady;
    private volatile boolean dashboardReady;
    public JdbcUnitOfWork(ConnectionFactory factory, Codec codec) {
        this(factory, codec, AggregateEnvelopeCipher.defaultDevCipher(codec), null);
    }
    public JdbcUnitOfWork(ConnectionFactory factory, Codec codec, AutoCloseable closer) {
        this(factory, codec, AggregateEnvelopeCipher.defaultDevCipher(codec), closer);
    }
    public JdbcUnitOfWork(ConnectionFactory factory, Codec codec, AggregateEnvelopeCipher cipher,
            AutoCloseable closer) {
        this.factory = Objects.requireNonNull(factory, "factory");
        this.snapshots = new JdbcSnapshotMapper(codec, cipher);
        this.rotation = new JdbcKeyRotation(factory, snapshots, cipher);
        this.closer = closer;
    }
    public JdbcUnitOfWork(DataSource dataSource, Codec codec) {
        this(dataSource::getConnection, codec, AggregateEnvelopeCipher.defaultDevCipher(codec),
                dataSource instanceof AutoCloseable c ? c : null);
    }
    public JdbcUnitOfWork(DataSource dataSource, Codec codec, AggregateEnvelopeCipher cipher) {
        this(dataSource::getConnection, codec, cipher, dataSource instanceof AutoCloseable c ? c : null);
    }
    public JdbcUnitOfWork(String url, String username, String password, Codec codec) {
        this(() -> DriverManager.getConnection(url, username, password), codec,
                AggregateEnvelopeCipher.defaultDevCipher(codec), null);
    }
    public JdbcUnitOfWork(String url, String username, String password, Codec codec, AggregateEnvelopeCipher cipher) {
        this(() -> DriverManager.getConnection(url, username, password), codec, cipher, null);
    }
    /** Complete pending manual-SQL backfill before an application accepts requests. */
    public void prepareCatalog() {
        try (var connection = factory.open()) {
            ensureCatalogReady(connection);
            ensureDashboardReady(connection);
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    private void ensureCatalogReady(Connection connection) throws SQLException {
        if (!catalogReady) {
            CatalogProjectionRebuild.ensureReady(connection, snapshots);
            catalogReady = true;
        }
    }
    private void ensureDashboardReady(Connection connection) throws SQLException {
        if (!dashboardReady) {
            try {
                if (DashboardProjectionRebuild.ensureReady(connection, snapshots)) {
                    dashboardReady = true;
                }
            } catch (SQLException e) {
                // Read-only backup verification accounts cannot execute backfill writes; fall back to snapshot scan.
                if (e.getErrorCode() == 1290 || e.getErrorCode() == 1142) {
                    return;
                }
                throw e;
            }
        }
    }
    private static final int MAX_DEADLOCK_RETRIES = 3;
    @Override
    public <T> T transact(Function<Repository, T> work) {
        for (int attempt = 1;; attempt++) {
            boolean retryDeadlock = false;
            boolean committed = false;
            try (var connection = openWriteConnection()) {
                ensureCatalogReady(connection);
                ensureDashboardReady(connection);
                connection.setAutoCommit(false);
                connection.setReadOnly(false);
                connection.setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
                T result;
                try {
                    result = work.apply(new JdbcRepository(
                            connection, snapshots, true, () -> this.dashboardReady = false));
                } catch (RuntimeException | Error transactionFailure) {
                    rollback(connection, transactionFailure);
                    retryDeadlock = isDeadlockConflict(transactionFailure);
                    throw transactionFailure;
                }
                try {
                    connection.commit();
                } catch (SQLException e) {
                    // A lost acknowledgement can follow a durable commit. Never replay this callback.
                    retryDeadlock = e.getErrorCode() == 1213;
                    RuntimeException failure = retryDeadlock || "40000".equals(e.getSQLState())
                            || "40001".equals(e.getSQLState())
                                    ? sqlError(e)
                                    : new IllegalStateException("Database commit outcome unknown", e);
                    rollback(connection, failure);
                    throw failure;
                }
                committed = true;
                return result;
            } catch (SQLException e) {
                if (committed)
                    throw new IllegalStateException("Database committed; connection close failed", e);
                throw sqlError(e, attempt);
            } catch (RuntimeException failure) {
                int cleanupFailures = recordTransactionExit(failure, attempt);
                // The lease has been returned here. A close/rollback failure also ends automatic retries.
                if (!retryDeadlock || cleanupFailures != 0 || attempt >= MAX_DEADLOCK_RETRIES
                        || !backoffDeadlock(attempt))
                    throw failure;
            }
        }
    }
    private static int recordTransactionExit(RuntimeException failure, int attempt) {
        // Resource close can suppress on the driver cause; rollback and lease return can suppress on the wrapper.
        int cleanupFailures = 0;
        var seen = Collections.newSetFromMap(new IdentityHashMap<Throwable, Boolean>());
        for (Throwable current = failure; current != null && seen.add(current); current = current.getCause())
            cleanupFailures += current.getSuppressed().length;
        if (failure instanceof DatabaseRetryableConflict conflict)
            conflict.recordTransactionExit(attempt, cleanupFailures);
        return cleanupFailures;
    }
    private static void rollback(Connection connection, Throwable failure) {
        try {
            connection.rollback();
        } catch (SQLException cleanup) {
            failure.addSuppressed(cleanup);
        }
    }
    private Connection openWriteConnection() {
        try {
            return factory.open();
        } catch (SQLException e) {
            throw new IllegalStateException("Database write connection acquisition failed", e);
        }
    }
    private static boolean isDeadlockConflict(Throwable t) {
        for (Throwable cur = t; cur != null; cur = cur.getCause()) {
            if (cur instanceof SQLException sql && sql.getErrorCode() == 1213)
                return true;
        }
        return false;
    }
    private static boolean backoffDeadlock(int attempt) {
        if (Thread.currentThread().isInterrupted())
            return false;
        try {
            Thread.sleep(15L * attempt);
            return true;
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            return false;
        }
    }
    @Override
    public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
        return read(work, true);
    }
    @Override
    public <T> T readOnly(Function<ReadRepository, T> work) {
        // Snapshot-only verification can inspect an older backup without migrating it.
        return read(work::apply, false);
    }
    private <T> T read(Function<CatalogReadRepository, T> work, boolean catalog) {
        try (var connection = factory.open()) {
            if (catalog)
                ensureCatalogReady(connection);
            ensureDashboardReady(connection);
            connection.setAutoCommit(false);
            connection.setReadOnly(true);
            connection.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            try {
                T result = work.apply(new JdbcRepository(
                        connection, snapshots, false, () -> this.dashboardReady = false));
                connection.rollback();
                return result;
            } catch (RuntimeException | Error e) {
                try {
                    connection.rollback();
                } catch (SQLException rollback) {
                    e.addSuppressed(rollback);
                }
                throw e;
            } finally {
                try {
                    connection.setReadOnly(false);
                } catch (SQLException ignored) {
                }
            }
        } catch (DatabaseRetryableConflict conflict) {
            recordTransactionExit(conflict, 1);
            throw conflict;
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    @Override
    public boolean healthy() {
        try (var connection = factory.open()) {
            return connection.isValid(2);
        } catch (Exception e) {
            return false;
        }
    }
    @Override
    public String activeEncryptionKeyId() {
        return rotation.activeEncryptionKeyId();
    }
    @Override
    public PiiEncryptionStatus piiEncryptionStatus() {
        return rotation.piiEncryptionStatus();
    }
    @Override
    public int reencryptSensitiveAggregates(int batchLimit) {
        return rotation.reencryptSensitiveAggregates(batchLimit);
    }
    @Override
    public void close() {
        if (closer != null)
            try {
                closer.close();
            } catch (Exception e) {
                throw new IllegalStateException("Failed to close JDBC pool", e);
            }
    }
    static RuntimeException sqlError(SQLException sqlException) {
        return sqlError(sqlException, 1);
    }
    private static RuntimeException sqlError(SQLException sqlException, int attempt) {
        if (sqlException.getSQLState() != null && sqlException.getSQLState().startsWith("23"))
            return constraintConflict(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT, sqlException);
        if (sqlException.getErrorCode() == 1213 || sqlException.getErrorCode() == 1205) {
            var conflict = new DatabaseRetryableConflict(sqlException);
            recordTransactionExit(conflict, attempt);
            return conflict;
        }
        return new IllegalStateException(
                "Database operation failed; check server-side SQLState " + sqlException.getSQLState(), sqlException);
    }
    static BusinessException constraintConflict(ErrorCode code, SQLException failure) {
        var conflict = new BusinessException(code);
        // Duplicate-key diagnostics may contain the claim value. Retain only the driver classification.
        conflict.initCause(
                new SQLException("Database constraint violation", failure.getSQLState(), failure.getErrorCode()));
        return conflict;
    }
}
