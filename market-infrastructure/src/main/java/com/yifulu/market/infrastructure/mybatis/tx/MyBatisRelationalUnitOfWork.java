package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.trade.adapter.repository.BuyerAddressStore;
import com.yifulu.market.domain.trade.adapter.repository.BuyerFavoriteStore;
import com.yifulu.market.domain.shared.InfraStoreProvider;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryAdapter;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserRoleStore;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserSessionStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisAuditLogStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisEvidenceStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisInboxStore;
import com.yifulu.market.infrastructure.mybatis.operations.ReviewRecordDao;
import com.yifulu.market.infrastructure.mybatis.operations.query.DashboardQueryAdapter;
import com.yifulu.market.infrastructure.mybatis.operations.query.ReconciliationQueryAdapter;
import com.yifulu.market.infrastructure.mybatis.pii.MyBatisPiiRotationService;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisBuyerAddressStore;
import com.yifulu.market.infrastructure.mybatis.trade.MyBatisBuyerFavoriteStore;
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
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
import java.util.function.Function;
import javax.sql.DataSource;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 关系型事务工作单元（基于原生 Spring {@link DataSourceTransactionManager} +
 * {@link org.springframework.transaction.support.TransactionTemplate} + {@link SqlSessionTemplate}）。
 *
 * <p>与原生 Spring {@code @Mapper} / {@code @Transactional} 共享同一个事务 JDBC 连接，同时严格保持：
 * <ul>
 *   <li>{@link #transact(Function)}：使用 {@code PROPAGATION_REQUIRED + ISOLATION_READ_COMMITTED}。当处于外层
 *       {@code @Transactional} 或已由 {@code @RetryOnDeadlock}（Resilience4j {@code Retry}）接管死锁重试时，仅执行单次尝试，
 *       彻底消除双层重试放大；仅对未标注 {@code @RetryOnDeadlock} 的直接调用保留 3 次带随机抖动的指数退避兜底重试
 *       （仅在 {@code cleanupFailures == 0} 且 MySQL 1213 时重试）。1205 锁等待超时与耗尽 1213 翻译为
 *       {@link DatabaseRetryableConflict}，SQLState {@code 23*} 翻译为 {@code DATABASE_CONSTRAINT_CONFLICT}，
 *       不确定提交失败翻译为受控 {@link IllegalStateException}；</li>
 *   <li>{@link #readOnly(Function)} / {@link #readCatalog(Function)}：使用
 *       {@code PROPAGATION_REQUIRED + ISOLATION_REPEATABLE_READ + readOnly=true}，退出时强制回滚释放 MVCC 快照；</li>
 *   <li>强制通过 {@link MyBatisConfigurationGuard#verify(SqlSessionFactory)}（锁死 {@code LocalCacheScope.STATEMENT}
 *       与 {@code cacheEnabled=false}）。</li>
 * </ul>
 */
public final class MyBatisRelationalUnitOfWork implements CatalogUnitOfWork, InfraStoreProvider {
    private static final int MAX_DEADLOCK_RETRIES = 3;
    private static final long STANDALONE_DEADLOCK_BACKOFF_INITIAL_MS = 15L;
    private static final int MYSQL_DEADLOCK_CODE = 1213;
    private static final int MYSQL_LOCK_WAIT_TIMEOUT_CODE = 1205;
    private static final ThreadLocal<Integer> EXTERNAL_DEADLOCK_RETRY_DEPTH = new ThreadLocal<>();

    private final DataSource dataSource;
    private final SpringMyBatisTx tx;
    private final FieldCryptoSupport cryptoSupport;
    private final Clock clock;
    private final AggregateAdapterRegistry registry;
    private final IdentityMerchantAggregateAdapter identityMerchant;
    private final TradePaymentAggregateAdapter tradePayment;
    private final FulfillmentInvoiceAggregateAdapter fulfillmentInvoice;
    private final CatalogQueryAdapter catalogQueries;
    private final DashboardQueryAdapter dashboardQueries;
    private final ReconciliationQueryAdapter reconciliationQueries;
    private final MyBatisPiiRotationService piiRotation;
    private final AuditLogStore auditLogStore;
    private final InboxStore inboxStore;
    private final EvidenceStore evidenceStore;
    private final ReviewRecordStore reviewRecordStore;
    private final UserSessionStore userSessionStore;
    private final UserRoleStore userRoleStore;
    private final BuyerAddressStore buyerAddressStore;
    private final BuyerFavoriteStore buyerFavoriteStore;
    private final RelationalBatchHydrator batchHydrator;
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
        this(
                dataSource,
                new DataSourceTransactionManager(Objects.requireNonNull(dataSource, "dataSource")),
                MyBatisMapperRegistry.buildSpringSessionFactory(dataSource),
                null,
                cryptoSupport,
                fieldCipher,
                allowPlaintextRead,
                clock,
                closer);
    }

    public MyBatisRelationalUnitOfWork(
            DataSource dataSource,
            PlatformTransactionManager transactionManager,
            SqlSessionFactory sessionFactory,
            SqlSessionTemplate sqlSessionTemplate,
            FieldCryptoSupport cryptoSupport,
            FieldCipher fieldCipher,
            boolean allowPlaintextRead,
            Clock clock,
            AutoCloseable closer) {
        this.dataSource = Objects.requireNonNull(dataSource, "dataSource");
        Objects.requireNonNull(transactionManager, "transactionManager");
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        SqlSessionTemplate resolvedTemplate = sqlSessionTemplate != null
                ? sqlSessionTemplate
                : new SqlSessionTemplate(sessionFactory);
        this.tx = new SpringMyBatisTx(resolvedTemplate, transactionManager);
        this.cryptoSupport = Objects.requireNonNull(cryptoSupport, "cryptoSupport");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.batchHydrator = new RelationalBatchHydrator(this.cryptoSupport);
        this.identityMerchant = new IdentityMerchantAggregateAdapter(
                this.tx, this.cryptoSupport, this.clock, this.batchHydrator);
        var catalogInventory = new CatalogInventoryAggregateAdapter(batchHydrator);
        this.tradePayment = new TradePaymentAggregateAdapter(
                this.tx, this.cryptoSupport, this.clock, batchHydrator);
        this.fulfillmentInvoice = new FulfillmentInvoiceAggregateAdapter(
                this.tx, this.cryptoSupport, batchHydrator);
        var operationsInfrastructure = new OperationsInfrastructureAdapter(
                this.tx, this.cryptoSupport, batchHydrator);
        this.registry = new AggregateAdapterRegistry(List.of(
                this.identityMerchant,
                catalogInventory,
                this.tradePayment,
                this.fulfillmentInvoice,
                operationsInfrastructure));
        this.catalogQueries = new CatalogQueryAdapter(this.registry, this.identityMerchant);
        this.dashboardQueries = new DashboardQueryAdapter();
        this.reconciliationQueries = new ReconciliationQueryAdapter(
                this.catalogQueries, this.fulfillmentInvoice);
        this.piiRotation = new MyBatisPiiRotationService(
                this.tx,
                Objects.requireNonNull(fieldCipher, "fieldCipher"),
                allowPlaintextRead);
        this.auditLogStore = new MyBatisAuditLogStore(this.tx.sqlSession());
        this.inboxStore = new MyBatisInboxStore(this.tx.sqlSession());
        this.evidenceStore = new MyBatisEvidenceStore(this.tx.sqlSession());
        this.reviewRecordStore = new ReviewRecordDao(this.tx.sqlSession(), this.cryptoSupport);
        this.userSessionStore = new MyBatisUserSessionStore(this.tx.sqlSession(), this.clock);
        this.userRoleStore = new MyBatisUserRoleStore(this.tx.sqlSession(), this.clock, this.cryptoSupport);
        this.buyerAddressStore = new MyBatisBuyerAddressStore(this.tx.sqlSession(), this.cryptoSupport);
        this.buyerFavoriteStore = new MyBatisBuyerFavoriteStore(this.tx.sqlSession());
        this.closer = closer;
    }

    /** 暴露已通过配置守卫校验的底层 {@link SqlSessionFactory}（供集成测试与 EXPLAIN 门禁校验）。 */
    public SqlSessionFactory sessionFactory() {
        return tx.sessionFactory();
    }

    /** 暴露共享 Spring 托管 {@link SqlSessionTemplate}（与原生 {@code @Mapper} 共享同一事务连接）。 */
    public SqlSessionTemplate sqlSessionTemplate() {
        return tx.sqlSession();
    }

    /** 暴露共享 Spring {@link PlatformTransactionManager}。 */
    public PlatformTransactionManager transactionManager() {
        return tx.transactionManager();
    }

    /** 暴露本工作单元装配的字段加解密与盲索引支持对象（供集成测试验证密钥轮换前后盲索引一致性）。 */
    public FieldCryptoSupport cryptoSupport() {
        return cryptoSupport;
    }

    @Override
    public AuditLogStore auditLogStore() {
        return auditLogStore;
    }

    @Override
    public InboxStore inboxStore() {
        return inboxStore;
    }

    @Override
    public EvidenceStore evidenceStore() {
        return evidenceStore;
    }

    @Override
    public ReviewRecordStore reviewRecordStore() {
        return reviewRecordStore;
    }

    @Override
    public UserSessionStore userSessionStore() {
        return userSessionStore;
    }

    @Override
    public UserRoleStore userRoleStore() {
        return userRoleStore;
    }

    @Override
    public BuyerAddressStore buyerAddressStore() {
        return buyerAddressStore;
    }

    @Override
    public BuyerFavoriteStore buyerFavoriteStore() {
        return buyerFavoriteStore;
    }

    /**
     * 声明当前线程已由外层 {@code @RetryOnDeadlock} 切面（Resilience4j {@code Retry}）接管死锁重试，
     * 使 {@link #transact(Function)} 仅执行单次尝试并在发生 1213 死锁时直接抛出 {@link DatabaseRetryableConflict}
     * （{@code attempts = 1}），彻底避免双层重试放大。
     */
    public static ExternalRetryScope enterExternalDeadlockRetry() {
        Integer depth = EXTERNAL_DEADLOCK_RETRY_DEPTH.get();
        EXTERNAL_DEADLOCK_RETRY_DEPTH.set(depth == null ? 1 : depth + 1);
        return new ExternalRetryScope();
    }

    public static boolean isExternalDeadlockRetryActive() {
        Integer depth = EXTERNAL_DEADLOCK_RETRY_DEPTH.get();
        return depth != null && depth > 0;
    }

    public static final class ExternalRetryScope implements AutoCloseable {
        private boolean closed;

        private ExternalRetryScope() {
        }

        @Override
        public void close() {
            if (closed) {
                return;
            }
            closed = true;
            Integer depth = EXTERNAL_DEADLOCK_RETRY_DEPTH.get();
            if (depth == null || depth <= 1) {
                EXTERNAL_DEADLOCK_RETRY_DEPTH.remove();
            } else {
                EXTERNAL_DEADLOCK_RETRY_DEPTH.set(depth - 1);
            }
        }
    }

    @Override
    public <T> T transact(Function<Repository, T> work) {
        Objects.requireNonNull(work, "work");
        boolean joinedOuterTx = TransactionSynchronizationManager.isActualTransactionActive();
        if (joinedOuterTx || isExternalDeadlockRetryActive()) {
            return executeWriteAttempt(work, 1);
        }
        for (int attempt = 1;; attempt++) {
            try {
                return executeWriteAttempt(work, attempt);
            } catch (RuntimeException failure) {
                boolean retryDeadlock = failure instanceof DatabaseRetryableConflict conflict
                        && conflict.cleanupFailures() == 0
                        && conflict.vendorCode() == MYSQL_DEADLOCK_CODE;
                if (!retryDeadlock || attempt >= MAX_DEADLOCK_RETRIES || !backoffDeadlockWithJitter(attempt)) {
                    throw failure;
                }
            }
        }
    }

    private <T> T executeWriteAttempt(Function<Repository, T> work, int attempt) {
        Throwable[] workFailure = {null};
        boolean[] workSucceeded = {false};
        try {
            return tx.writeTxTemplate().execute(status -> {
                try {
                    T result = work.apply(newRepository(tx.sqlSession(), true));
                    workSucceeded[0] = true;
                    return result;
                } catch (RuntimeException | Error ex) {
                    workFailure[0] = ex;
                    throw ex;
                }
            });
        } catch (RuntimeException txFailure) {
            RuntimeException failure;
            if (workSucceeded[0]) {
                failure = translateCommitFailure(txFailure, attempt);
            } else if (workFailure[0] != null) {
                Throwable primary = workFailure[0];
                if (primary instanceof Error error) {
                    if (txFailure != primary) {
                        error.addSuppressed(txFailure);
                    }
                    throw error;
                }
                RuntimeException translated = translateIfNeeded(primary, attempt);
                failure = translated != null
                        ? translated
                        : (primary instanceof RuntimeException runtime ? runtime : txFailure);
                if (txFailure != primary) {
                    failure.addSuppressed(txFailure);
                }
            } else {
                RuntimeException translated = translateIfNeeded(txFailure, attempt);
                failure = translated != null ? translated : txFailure;
            }
            recordTransactionExit(failure, attempt);
            throw failure;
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
            throw new IllegalStateException("关闭关系型数据源失败", ex);
        }
    }

    private <T> T executeReadSnapshot(Function<CatalogReadRepository, T> work) {
        try {
            return tx.readSnapshotTxTemplate().execute(status -> {
                T result = work.apply(newRepository(tx.sqlSession(), false));
                if (status.isNewTransaction()) {
                    status.setRollbackOnly();
                }
                return result;
            });
        } catch (RuntimeException failure) {
            RuntimeException translated = translateIfNeeded(failure, 1);
            RuntimeException effective = translated != null ? translated : failure;
            if (effective instanceof DatabaseRetryableConflict) {
                recordTransactionExit(effective, 1);
            }
            throw effective;
        }
    }

    private MyBatisRelationalRepository newRepository(SqlSession session, boolean writable) {
        return new MyBatisRelationalRepository(
                session,
                registry,
                identityMerchant,
                tradePayment,
                fulfillmentInvoice,
                catalogQueries,
                dashboardQueries,
                reconciliationQueries,
                batchHydrator,
                writable);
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

    private static boolean backoffDeadlockWithJitter(int attempt) {
        if (Thread.currentThread().isInterrupted()) {
            return false;
        }
        long baseMs = STANDALONE_DEADLOCK_BACKOFF_INITIAL_MS << Math.min(attempt - 1, 4);
        long minMs = Math.max(1L, baseMs / 2L);
        long maxMs = Math.max(minMs, baseMs + baseMs / 2L);
        long jitteredMs = ThreadLocalRandom.current().nextLong(minMs, maxMs + 1L);
        LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(jitteredMs));
        return !Thread.currentThread().isInterrupted();
    }
}
