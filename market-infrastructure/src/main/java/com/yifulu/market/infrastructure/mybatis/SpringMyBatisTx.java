package com.yifulu.market.infrastructure.mybatis;

import java.util.Collection;
import java.util.Objects;
import java.util.function.Function;
import java.util.function.Supplier;
import javax.sql.DataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 原生 Spring 事务（{@link DataSourceTransactionManager} + {@link TransactionTemplate}）与
 * {@link SqlSessionTemplate} 统一持久层执行底座。
 *
 * <p>彻底取代 6 个手写 {@code ThreadLocal<SqlSession>} 会话管理器：
 * <ul>
 *   <li>外层已开启 Spring 事务（例如 {@code MyBatisRelationalUnitOfWork} 或 {@code @Transactional}）时，
 *       所有子仓储与原生 {@code @Mapper} 自动共享同一 JDBC 连接与事务上下文；</li>
 *   <li>无外层事务时按需开启受控短写事务（{@code READ_COMMITTED} 或 {@code REPEATABLE_READ}）或
 *       只读快照事务（{@code REPEATABLE_READ} + {@code readOnly=true}，退出时强制回滚释放 MVCC 视图）；</li>
 *   <li>通过 Spring 原生 {@link TransactionSynchronizationManager} 守卫 {@code SELECT ... FOR UPDATE}
 *       只能在活跃写事务中执行。</li>
 * </ul>
 */
public final class SpringMyBatisTx {
    private final SqlSessionTemplate sqlSessionTemplate;
    private final PlatformTransactionManager transactionManager;
    private final TransactionTemplate writeTxTemplate;
    private final TransactionTemplate repeatableReadWriteTxTemplate;
    private final TransactionTemplate readSnapshotTxTemplate;

    public SpringMyBatisTx(
            SqlSessionTemplate sqlSessionTemplate,
            PlatformTransactionManager transactionManager) {
        this.sqlSessionTemplate = Objects.requireNonNull(sqlSessionTemplate, "sqlSessionTemplate");
        this.transactionManager = Objects.requireNonNull(transactionManager, "transactionManager");
        SqlSessionFactory factory = sqlSessionTemplate.getSqlSessionFactory();
        MyBatisConfigurationGuard.verify(factory);
        verifySpringManagedTransactionFactory(factory);
        this.writeTxTemplate = newTxTemplate(
                transactionManager, TransactionDefinition.ISOLATION_READ_COMMITTED, false);
        this.repeatableReadWriteTxTemplate = newTxTemplate(
                transactionManager, TransactionDefinition.ISOLATION_REPEATABLE_READ, false);
        this.readSnapshotTxTemplate = newTxTemplate(
                transactionManager, TransactionDefinition.ISOLATION_REPEATABLE_READ, true);
    }

    /** 基于已校验的 Spring 托管 {@link SqlSessionFactory} 构建共享事务与会话模板执行器。 */
    public static SpringMyBatisTx of(SqlSessionFactory sessionFactory) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
        verifySpringManagedTransactionFactory(sessionFactory);
        Environment env = sessionFactory.getConfiguration().getEnvironment();
        if (env == null || env.getDataSource() == null) {
            throw new IllegalArgumentException("Spring 托管 SqlSessionFactory 必须绑定非空 DataSource");
        }
        var txManager = new DataSourceTransactionManager(env.getDataSource());
        var template = new SqlSessionTemplate(sessionFactory);
        return new SpringMyBatisTx(template, txManager);
    }

    /** 为数据源与受控 Mapper 集合构建完整的 Spring MyBatis 事务底座（含配置守卫）。 */
    public static SpringMyBatisTx from(DataSource dataSource, Collection<Class<?>> mappers) {
        SqlSessionFactory factory = MyBatisConfigurationGuard.buildSpringSessionFactory(dataSource, mappers);
        return of(factory);
    }

    public SqlSessionTemplate sqlSession() {
        return sqlSessionTemplate;
    }

    public SqlSessionFactory sessionFactory() {
        return sqlSessionTemplate.getSqlSessionFactory();
    }

    public PlatformTransactionManager transactionManager() {
        return transactionManager;
    }

    public TransactionTemplate writeTxTemplate() {
        return writeTxTemplate;
    }

    public TransactionTemplate readSnapshotTxTemplate() {
        return readSnapshotTxTemplate;
    }

    /** 判断当前线程是否处于活跃的非只读 Spring 事务内。 */
    public boolean isInActiveWriteTransaction() {
        return TransactionSynchronizationManager.isActualTransactionActive()
                && !TransactionSynchronizationManager.isCurrentTransactionReadOnly();
    }

    /** 校验当前线程处于活跃写事务，否则 fail-fast 抛出 {@link IllegalStateException}。 */
    public SqlSession requireActiveWriteSession() {
        if (!isInActiveWriteTransaction()) {
            throw new IllegalStateException("SELECT ... FOR UPDATE 必须在活跃写事务内执行");
        }
        return sqlSessionTemplate;
    }

    /** 在活跃写事务内执行回调（用于 {@code SELECT ... FOR UPDATE} 悲观行锁查询）。 */
    public <T> T inActiveWriteSession(Function<SqlSession, T> action) {
        Objects.requireNonNull(action, "action");
        return action.apply(requireActiveWriteSession());
    }

    /** 单语句只读查询：处于活跃事务时自动共享事务连接，否则通过 {@link SqlSessionTemplate} 独立执行并关闭。 */
    public <T> T inSingleRead(Function<SqlSession, T> action) {
        Objects.requireNonNull(action, "action");
        return action.apply(sqlSessionTemplate);
    }

    /** 多查询只读快照：处于活跃事务时直接复用当前事务连接；否则开启 {@code REPEATABLE_READ + readOnly=true} 快照并回滚释放。 */
    public <T> T inReadSnapshot(Function<SqlSession, T> action) {
        Objects.requireNonNull(action, "action");
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            return action.apply(sqlSessionTemplate);
        }
        return readSnapshotTxTemplate.execute(status -> {
            T result = action.apply(sqlSessionTemplate);
            if (status.isNewTransaction()) {
                status.setRollbackOnly();
            }
            return result;
        });
    }

    public <T> T executeInReadSnapshot(Supplier<T> action) {
        Objects.requireNonNull(action, "action");
        return inReadSnapshot(ignored -> action.get());
    }

    /** 写事务：复用外层活跃写事务（禁止在只读事务内写入）；否则开启 {@code READ_COMMITTED} 短写事务。 */
    public <T> T inWriteTransaction(Function<SqlSession, T> action) {
        Objects.requireNonNull(action, "action");
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            if (TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
                throw new IllegalStateException("只读快照事务内禁止执行数据库写操作");
            }
            return action.apply(sqlSessionTemplate);
        }
        return writeTxTemplate.execute(status -> action.apply(sqlSessionTemplate));
    }

    public <T> T executeInWriteTransaction(Supplier<T> action) {
        Objects.requireNonNull(action, "action");
        return inWriteTransaction(ignored -> action.get());
    }

    public void runInWriteTransaction(Runnable action) {
        Objects.requireNonNull(action, "action");
        inWriteTransaction(ignored -> {
            action.run();
            return null;
        });
    }

    /** {@code REPEATABLE_READ} 写事务：复用外层活跃写事务，否则开启独立 {@code REPEATABLE_READ} 写事务。 */
    public <T> T inRepeatableReadTransaction(Function<SqlSession, T> action) {
        Objects.requireNonNull(action, "action");
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            if (TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
                throw new IllegalStateException("只读快照事务内禁止执行数据库写操作");
            }
            return action.apply(sqlSessionTemplate);
        }
        return repeatableReadWriteTxTemplate.execute(status -> action.apply(sqlSessionTemplate));
    }

    public <T> T executeInRepeatableReadTransaction(Supplier<T> action) {
        Objects.requireNonNull(action, "action");
        return inRepeatableReadTransaction(ignored -> action.get());
    }

    private static TransactionTemplate newTxTemplate(
            PlatformTransactionManager txManager, int isolationLevel, boolean readOnly) {
        var template = new TransactionTemplate(txManager);
        template.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRED);
        template.setIsolationLevel(isolationLevel);
        template.setReadOnly(readOnly);
        return template;
    }

    private static void verifySpringManagedTransactionFactory(SqlSessionFactory factory) {
        Environment env = factory.getConfiguration().getEnvironment();
        if (env != null && !(env.getTransactionFactory() instanceof SpringManagedTransactionFactory)) {
            throw new IllegalArgumentException(
                    "SpringMyBatisTx 要求 SqlSessionFactory 使用 SpringManagedTransactionFactory，当前为: "
                            + (env.getTransactionFactory() == null
                                    ? "null"
                                    : env.getTransactionFactory().getClass().getName()));
        }
    }
}
