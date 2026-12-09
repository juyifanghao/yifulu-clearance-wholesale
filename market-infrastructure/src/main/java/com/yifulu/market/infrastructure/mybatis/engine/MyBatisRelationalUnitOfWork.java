package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.fulfillment.FulfillmentSessionContext;
import com.yifulu.market.infrastructure.mybatis.operations.OperationsWriteTx;
import com.yifulu.market.infrastructure.mybatis.trade.TradeTransactionManager;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.TransactionIsolationLevel;

/**
 * 阶段 2 关系型主引擎统一工作单元（实现 {@link CatalogUnitOfWork}）。
 *
 * <p>核心语义与原 {@code JdbcUnitOfWork} 严格等价，但全面直连 V1–V4 61 张关系表，零 {@code aggregate_snapshot}：
 * <ul>
 *   <li>{@link #transact(Function)}：在单次 {@code SqlSession}（{@code autoCommit=false}、{@code READ_COMMITTED}）
 *       内原子执行跨 38 聚合的读写与行锁操作；MySQL 死锁（1213）自动退避重试最多 3 次，锁等待超时（1205）
 *       映射为 {@link DatabaseRetryableConflict}，外键/唯一约束冲突映射为受控 {@link BusinessException}；</li>
 *   <li>{@link #readOnly(Function)} / {@link #readCatalog(Function)}：在单次 {@code REPEATABLE_READ}
 *       只读快照事务内执行，结束时强制 {@code rollback(true)} 释放 MVCC 快照，杜绝跨查询撕裂读；</li>
 *   <li>强制通过 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)}（全局 {@code LocalCacheScope.STATEMENT}
 *       + 关闭二级缓存 + 零隐式插件）。</li>
 * </ul>
 */
public final class MyBatisRelationalUnitOfWork implements CatalogUnitOfWork {
    private static final int MAX_DEADLOCK_RETRIES = 3;
    private static final int MYSQL_DEADLOCK_CODE = 1213;
    private static final int MYSQL_LOCK_WAIT_TIMEOUT_CODE = 1205;

    private final DataSource dataSource;
    private final SqlSessionFactory realSessionFactory;
    private final TransactionBoundSqlSessionFactory boundSessionFactory;
    private final TradeTransactionManager tradeTxManager;
    private final FieldCryptoSupport cryptoSupport;
    private final Clock clock;
    private final AggregateAdapterRegistry registry;
    private final IdentityMerchantAggregateAdapter identityMerchant;
    private final TradePaymentAggregateAdapter tradePayment;
    private final RelationalCatalogQueryAdapter catalogQueries;
    private final RelationalDashboardQueryAdapter dashboardQueries;
    private final RelationalReconciliationQueryAdapter reconciliationQueries;
    private final RelationalPiiRotationService piiRotation;
    private final AutoCloseable closer;

    public MyBatisRelationalUnitOfWork(
            DataSource dataSource,
            FieldCryptoSupport cryptoSupport,
            FieldCipher fieldCipher,
            boolean allowPlaintextRead,
            Clock clock) {
        this(
                dataSource,
                cryptoSupport,
                fieldCipher,
                allowPlaintextRead,
                clock,
                dataSource instanceof AutoCloseable closeable ? closeable : null);
    }

    public MyBatisRelationalUnitOfWork(
            DataSource dataSource,
            FieldCryptoSupport cryptoSupport,
            FieldCipher fieldCipher,
            boolean allowPlaintextRead,
            Clock clock,
            AutoCloseable closer) {
        this.dataSource = Objects.requireNonNull(dataSource, "dataSource");
        this.realSessionFactory = RelationalEngineMappers.buildGuardedSessionFactory(dataSource);
        MyBatisConfigurationGuard.verify(this.realSessionFactory);
        this.boundSessionFactory = new TransactionBoundSqlSessionFactory(this.realSessionFactory);
        this.tradeTxManager = new TradeTransactionManager(this.boundSessionFactory);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
        var batchHydrator = new RelationalBatchHydrator(this.cryptoSupport);
        this.identityMerchant = new IdentityMerchantAggregateAdapter(
                this.boundSessionFactory, this.cryptoSupport, this.clock, batchHydrator);
        var catalogInventory = new CatalogInventoryAggregateAdapter(batchHydrator);
        this.tradePayment = new TradePaymentAggregateAdapter(
                this.boundSessionFactory, this.tradeTxManager, this.cryptoSupport, this.clock, batchHydrator);
        var fulfillmentInvoice = new FulfillmentInvoiceAggregateAdapter(
                this.boundSessionFactory, this.cryptoSupport, batchHydrator);
        var operationsInfrastructure = new OperationsInfrastructureAdapter(
                this.boundSessionFactory, this.cryptoSupport, this.clock, batchHydrator);
        this.registry = new AggregateAdapterRegistry(List.of(
                this.identityMerchant,
                catalogInventory,
                this.tradePayment,
                fulfillmentInvoice,
                operationsInfrastructure));
        this.catalogQueries = new RelationalCatalogQueryAdapter(this.registry, this.identityMerchant);
        this.dashboardQueries = new RelationalDashboardQueryAdapter();
        this.reconciliationQueries = new RelationalReconciliationQueryAdapter(
                this.catalogQueries, fulfillmentInvoice);
        this.piiRotation = new RelationalPiiRotationService(
                this.realSessionFactory,
                Objects.requireNonNull(fieldCipher, "fieldCipher"),
                allowPlaintextRead);
        this.closer = closer;
    }

    /** 暴露已通过配置守卫校验的底层 {@link SqlSessionFactory}（供集成测试与 EXPLAIN 门禁校验）。 */
    public SqlSessionFactory sessionFactory() {
        return realSessionFactory;
    }

    /** 暴露本工作单元装配的字段加解密与盲索引支持对象（供集成测试验证密钥轮换前后盲索引一致性）。 */
    public FieldCryptoSupport cryptoSupport() {
        return cryptoSupport;
    }

    @Override
    public <T> T transact(Function<Repository, T> work) {
        Objects.requireNonNull(work, "work");
        for (int attempt = 1;; attempt++) {
            boolean retryDeadlock = false;
            boolean committed = false;
            try (SqlSession realSession = realSessionFactory.openSession(TransactionIsolationLevel.READ_COMMITTED)) {
                prepareWritableConnection(realSession);
                T result;
                try {
                    result = runBoundWriteSession(realSession, work);
                } catch (RuntimeException | Error transactionFailure) {
                    rollbackQuietly(realSession, transactionFailure);
                    RuntimeException translated = translateIfNeeded(transactionFailure, attempt);
                    retryDeadlock = isDeadlockConflict(transactionFailure) || isDeadlockConflict(translated);
                    if (translated != null) {
                        throw translated;
                    }
                    throw transactionFailure;
                }
                try {
                    realSession.commit(true);
                } catch (RuntimeException commitFailure) {
                    retryDeadlock = isDeadlockConflict(commitFailure);
                    RuntimeException failure = translateCommitFailure(commitFailure, attempt);
                    rollbackQuietly(realSession, failure);
                    throw failure;
                }
                committed = true;
                return result;
            } catch (RuntimeException failure) {
                if (committed) {
                    throw new IllegalStateException("事务已提交，但关闭底层数据库连接失败", failure);
                }
                int cleanupFailures = recordTransactionExit(failure, attempt);
                if (!retryDeadlock || cleanupFailures != 0 || attempt >= MAX_DEADLOCK_RETRIES
                        || !backoffDeadlock(attempt)) {
                    throw failure;
                }
            }
        }
    }

    @Override
    public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
        Objects.requireNonNull(work, "work");
        return executeReadSnapshot(work);
    }

    @Override
    public <T> T readOnly(Function<ReadRepository, T> work) {
        Objects.requireNonNull(work, "work");
        return executeReadSnapshot(work::apply);
    }

    @Override
    public boolean healthy() {
        try (Connection connection = dataSource.getConnection()) {
            return connection.isValid(2);
        } catch (Exception ignored) {
            return false;
        }
    }

    @Override
    public String activeEncryptionKeyId() {
        return piiRotation.activeKeyId();
    }

    @Override
    public PiiEncryptionStatus piiEncryptionStatus() {
        return piiRotation.status();
    }

    @Override
    public int reencryptSensitiveAggregates(int batchLimit) {
        return piiRotation.reencryptBatch(batchLimit);
    }

    @Override
    public void close() {
        if (closer == null) {
            return;
        }
        try {
            closer.close();
        } catch (Exception ex) {
            throw new IllegalStateException("关闭关系型主引擎数据源失败", ex);
        }
    }

    private <T> T runBoundWriteSession(SqlSession realSession, Function<Repository, T> work) {
        SqlSession nonClosing = new NonClosingSqlSession(realSession);
        boundSessionFactory.bind(realSession);
        try {
            return tradeTxManager.executeInWriteTransaction(() -> OperationsWriteTx.inWriteTransaction(
                    boundSessionFactory,
                    () -> FulfillmentSessionContext.withSession(
                            boundSessionFactory,
                            nonClosing,
                            () -> work.apply(newRepository(nonClosing, true)))));
        } finally {
            boundSessionFactory.unbind();
        }
    }

    private <T> T executeReadSnapshot(Function<CatalogReadRepository, T> work) {
        try (SqlSession realSession = realSessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            Connection connection = realSession.getConnection();
            setReadOnlySafely(connection, true);
            SqlSession nonClosing = new NonClosingSqlSession(realSession);
            boundSessionFactory.bind(realSession);
            try {
                T result = tradeTxManager.executeInReadSnapshot(() -> FulfillmentSessionContext.withSession(
                        boundSessionFactory,
                        nonClosing,
                        () -> work.apply(newRepository(nonClosing, false))));
                realSession.rollback(true);
                return result;
            } catch (RuntimeException | Error failure) {
                rollbackQuietly(realSession, failure);
                RuntimeException translated = translateIfNeeded(failure, 1);
                if (translated != null) {
                    throw translated;
                }
                throw failure;
            } finally {
                boundSessionFactory.unbind();
                setReadOnlySafely(connection, false);
            }
        } catch (DatabaseRetryableConflict conflict) {
            recordTransactionExit(conflict, 1);
            throw conflict;
        }
    }

    private MyBatisRelationalRepository newRepository(SqlSession nonClosing, boolean writable) {
        return new MyBatisRelationalRepository(
                nonClosing,
                registry,
                identityMerchant,
                tradePayment,
                catalogQueries,
                dashboardQueries,
                reconciliationQueries,
                clock,
                writable);
    }

    private static void prepareWritableConnection(SqlSession session) {
        try {
            Connection connection = session.getConnection();
            if (connection.isReadOnly()) {
                connection.setReadOnly(false);
            }
            if (connection.getAutoCommit()) {
                connection.setAutoCommit(false);
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("准备关系型写事务连接失败", ex);
        }
    }

    private static void setReadOnlySafely(Connection connection, boolean readOnly) {
        try {
            connection.setReadOnly(readOnly);
        } catch (SQLException ignored) {
            // 部分驱动在连接已失效时忽略只读标记复位
        }
    }

    private static void rollbackQuietly(SqlSession session, Throwable primaryFailure) {
        try {
            session.rollback(true);
        } catch (RuntimeException rollbackFailure) {
            primaryFailure.addSuppressed(rollbackFailure);
        }
    }

    private static RuntimeException translateIfNeeded(Throwable failure, int attempt) {
        if (failure instanceof BusinessException) {
            return null;
        }
        SQLException sqlException = findSqlException(failure);
        if (sqlException == null) {
            return null;
        }
        return translateSqlException(sqlException, attempt);
    }

    private static RuntimeException translateCommitFailure(RuntimeException commitFailure, int attempt) {
        SQLException sqlException = findSqlException(commitFailure);
        if (sqlException != null) {
            boolean retryableState = sqlException.getErrorCode() == MYSQL_DEADLOCK_CODE
                    || "40000".equals(sqlException.getSQLState())
                    || "40001".equals(sqlException.getSQLState());
            if (retryableState) {
                return translateSqlException(sqlException, attempt);
            }
        }
        return new IllegalStateException("数据库事务提交结果不确定", commitFailure);
    }

    private static RuntimeException translateSqlException(SQLException sqlException, int attempt) {
        if (sqlException.getSQLState() != null && sqlException.getSQLState().startsWith("23")) {
            var conflict = new BusinessException(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT);
            conflict.initCause(new SQLException(
                    "Database constraint violation", sqlException.getSQLState(), sqlException.getErrorCode()));
            return conflict;
        }
        if (sqlException.getErrorCode() == MYSQL_DEADLOCK_CODE
                || sqlException.getErrorCode() == MYSQL_LOCK_WAIT_TIMEOUT_CODE) {
            var conflict = new DatabaseRetryableConflict(sqlException);
            recordTransactionExit(conflict, attempt);
            return conflict;
        }
        return new IllegalStateException(
                "数据库操作失败，请检查服务端 SQLState " + sqlException.getSQLState(), sqlException);
    }

    private static SQLException findSqlException(Throwable failure) {
        var seen = Collections.newSetFromMap(new IdentityHashMap<Throwable, Boolean>());
        for (Throwable current = failure; current != null && seen.add(current); current = current.getCause()) {
            if (current instanceof SQLException sqlException) {
                return sqlException;
            }
        }
        return null;
    }

    private static boolean isDeadlockConflict(Throwable failure) {
        SQLException sqlException = findSqlException(failure);
        return sqlException != null && sqlException.getErrorCode() == MYSQL_DEADLOCK_CODE;
    }

    private static int recordTransactionExit(RuntimeException failure, int attempt) {
        int cleanupFailures = 0;
        var seen = Collections.newSetFromMap(new IdentityHashMap<Throwable, Boolean>());
        for (Throwable current = failure; current != null && seen.add(current); current = current.getCause()) {
            cleanupFailures += current.getSuppressed().length;
        }
        if (failure instanceof DatabaseRetryableConflict conflict) {
            conflict.recordTransactionExit(attempt, cleanupFailures);
        }
        return cleanupFailures;
    }

    private static boolean backoffDeadlock(int attempt) {
        if (Thread.currentThread().isInterrupted()) {
            return false;
        }
        try {
            Thread.sleep(15L * attempt);
            return true;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return false;
        }
    }
}
