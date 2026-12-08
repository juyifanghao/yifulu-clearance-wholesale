package com.yifulu.market.infrastructure.mybatis.trade;

import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import java.util.Objects;
import java.util.function.Function;
import java.util.function.Supplier;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.TransactionIsolationLevel;

/**
 * 交易域受控 MyBatis 事务与单快照一致读执行器（零 Spring 依赖）。
 *
 * <p>强制遵守多查询一致性读纪律：
 * <ul>
 *   <li>若当前线程已存在调用方开启的事务会话，直接复用以保持跨聚合原子性与行锁持有期；
 *       在复用活跃写事务会话执行读/加锁/嵌套写之前显式清理 MyBatis 一级会话缓存，
 *       避免 {@code READ_COMMITTED} 下出现“新主表 + 陈旧子表”撕裂读与丢失更新；</li>
 *   <li>独立读操作统一使用 {@code openSession(TransactionIsolationLevel.REPEATABLE_READ)}
 *       并在 {@code finally} 中执行 {@code session.rollback(true)}，严禁以 autocommit 拼装多表聚合；</li>
 *   <li>独立写操作统一使用 {@code openSession(TransactionIsolationLevel.READ_COMMITTED)} 并在异常时强制回滚。</li>
 * </ul>
 */
public final class TradeTransactionManager {
    private final SqlSessionFactory sessionFactory;
    private final ThreadLocal<SessionBinding> activeSession = new ThreadLocal<>();

    public TradeTransactionManager(SqlSessionFactory sessionFactory) {
        this.sessionFactory = Objects.requireNonNull(sessionFactory, "sessionFactory");
        MyBatisConfigurationGuard.verify(sessionFactory);
    }

    public SqlSessionFactory sessionFactory() {
        return sessionFactory;
    }

    /** 在单事务写边界内运行跨仓储回调，支持悲观行锁（FOR UPDATE）跨多仓储持续持有至提交。 */
    public <T> T executeInWriteTransaction(Supplier<T> work) {
        Objects.requireNonNull(work, "work");
        return inWriteSession(ignored -> work.get());
    }

    /** 在单事务写边界内运行无返回值回调。 */
    public void runInWriteTransaction(Runnable work) {
        Objects.requireNonNull(work, "work");
        inWriteSession(ignored -> {
            work.run();
            return null;
        });
    }

    /** 在单快照 REPEATABLE_READ 只读事务内运行跨仓储读回调。 */
    public <T> T executeInReadSnapshot(Supplier<T> work) {
        Objects.requireNonNull(work, "work");
        return inReadSnapshot(ignored -> work.get());
    }

    /** 获取或开启单快照只读会话执行多查询一致读；绝不开启 autocommit。 */
    public <T> T inReadSnapshot(Function<SqlSession, T> work) {
        Objects.requireNonNull(work, "work");
        SessionBinding existing = activeSession.get();
        if (existing != null) {
            if (!existing.readOnly()) {
                existing.session().clearCache();
            }
            return invokeSafely(existing.session(), work);
        }
        SqlSession session = openGuardedSession(TransactionIsolationLevel.REPEATABLE_READ);
        activeSession.set(new SessionBinding(session, true));
        try {
            return invokeSafely(session, work);
        } finally {
            activeSession.remove();
            rollbackAndCloseQuietly(session);
        }
    }

    /** 必须在当前线程已开启的活跃写事务会话内执行（例如 SELECT ... FOR UPDATE 悲观行锁查询）。 */
    public <T> T inActiveWriteSession(Function<SqlSession, T> work) {
        Objects.requireNonNull(work, "work");
        SessionBinding existing = activeSession.get();
        if (existing == null || existing.readOnly()) {
            throw new IllegalStateException("SELECT ... FOR UPDATE 必须在活跃写事务内执行");
        }
        existing.session().clearCache();
        return invokeSafely(existing.session(), work);
    }

    /** 获取或开启写事务会话；仅在最外层事务完成时提交或回滚。 */
    public <T> T inWriteSession(Function<SqlSession, T> work) {
        Objects.requireNonNull(work, "work");
        SessionBinding existing = activeSession.get();
        if (existing != null) {
            if (existing.readOnly()) {
                throw new IllegalStateException("只读快照事务内禁止执行数据库写操作");
            }
            existing.session().clearCache();
            return invokeSafely(existing.session(), work);
        }
        SqlSession session = openGuardedSession(TransactionIsolationLevel.READ_COMMITTED);
        activeSession.set(new SessionBinding(session, false));
        try {
            T result = invokeSafely(session, work);
            commitSafely(session);
            return result;
        } catch (RuntimeException | Error failure) {
            rollbackQuietly(session, failure);
            throw failure;
        } finally {
            activeSession.remove();
            closeQuietly(session);
        }
    }

    private SqlSession openGuardedSession(TransactionIsolationLevel isolationLevel) {
        try {
            return sessionFactory.openSession(isolationLevel);
        } catch (RuntimeException ex) {
            throw TradeSqlExceptionTranslator.translate(ex);
        }
    }

    private static <T> T invokeSafely(SqlSession session, Function<SqlSession, T> work) {
        try {
            return work.apply(session);
        } catch (RuntimeException ex) {
            throw TradeSqlExceptionTranslator.translate(ex);
        }
    }

    private static void commitSafely(SqlSession session) {
        try {
            session.commit();
        } catch (RuntimeException ex) {
            throw TradeSqlExceptionTranslator.translate(ex);
        }
    }

    private static void rollbackQuietly(SqlSession session, Throwable primaryFailure) {
        try {
            session.rollback(true);
        } catch (RuntimeException rollbackFailure) {
            primaryFailure.addSuppressed(rollbackFailure);
        }
    }

    private static void rollbackAndCloseQuietly(SqlSession session) {
        try {
            session.rollback(true);
        } catch (RuntimeException ignored) {
        } finally {
            closeQuietly(session);
        }
    }

    private static void closeQuietly(SqlSession session) {
        try {
            session.close();
        } catch (RuntimeException ignored) {
        }
    }

    private record SessionBinding(SqlSession session, boolean readOnly) {}
}
