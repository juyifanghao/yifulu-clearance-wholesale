package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.types.*;
import javax.sql.DataSource;
import java.sql.*;
import java.util.*;
import java.util.function.*;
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
    private static final int MAX_DEADLOCK_RETRIES = 3;
    @Override
    public <T> T transact(Function<Repository, T> work) {
        for (int attempt = 1;; attempt++) {
            try (var connection = factory.open()) {
                ensureCatalogReady(connection);
                connection.setAutoCommit(false);
                connection.setReadOnly(false);
                connection.setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
                try {
                    T result = work.apply(new JdbcRepository(connection, snapshots, true));
                    connection.commit();
                    return result;
                } catch (RuntimeException | Error transactionFailure) {
                    try {
                        connection.rollback();
                    } catch (SQLException rollback) {
                        transactionFailure.addSuppressed(rollback);
                    }
                    if (isDeadlockConflict(transactionFailure) && attempt < MAX_DEADLOCK_RETRIES
                            && backoffDeadlock(attempt)) {
                        continue;
                    }
                    throw transactionFailure;
                }
            } catch (SQLException e) {
                if (e.getErrorCode() == 1213 && attempt < MAX_DEADLOCK_RETRIES && backoffDeadlock(attempt)) {
                    continue;
                }
                throw sqlError(e);
            }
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
            connection.setAutoCommit(false);
            connection.setReadOnly(true);
            connection.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            try {
                T result = work.apply(new JdbcRepository(connection, snapshots, false));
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
        if (sqlException.getSQLState() != null && sqlException.getSQLState().startsWith("23"))
            return new BusinessException("DATABASE_CONSTRAINT_CONFLICT");
        if (sqlException.getErrorCode() == 1213 || sqlException.getErrorCode() == 1205) {
            var ex = new BusinessException("DATABASE_RETRYABLE_CONFLICT");
            ex.initCause(sqlException);
            return ex;
        }
        return new IllegalStateException(
                "Database operation failed; check server-side SQLState " + sqlException.getSQLState(), sqlException);
    }
}
