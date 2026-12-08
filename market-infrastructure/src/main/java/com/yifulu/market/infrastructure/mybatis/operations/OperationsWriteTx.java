package com.yifulu.market.infrastructure.mybatis.operations;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.function.Supplier;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.TransactionIsolationLevel;

/**
 * 运维与对账域受控原生 MyBatis 会话与显式写事务边界辅助器（零 Spring 依赖）。
 *
 * <p>核心纪律：
 * <ul>
 *   <li>多语句只读拼装默认在单次 {@link TransactionIsolationLevel#REPEATABLE_READ} 快照中完成，
 *       并在 {@code finally} 显式执行 {@code session.rollback(true)} 结束读事务归还连接；</li>
 *   <li>{@code SELECT ... FOR UPDATE} 必须处于通过 {@link #inWriteTransaction(SqlSessionFactory, Supplier)}
 *       开启的活跃非自动提交、非只读写事务中，否则立即 fail-fast 抛出 {@link IllegalStateException}；</li>
 *   <li>单仓储写操作自动复用外层活跃写事务（由外层统一提交/回滚），无外层事务时独立开启短写事务提交。</li>
 * </ul>
 */
public final class OperationsWriteTx {
    private static final ThreadLocal<Map<SqlSessionFactory, SqlSession>> ACTIVE_WRITE_SESSIONS = new ThreadLocal<>();

    private OperationsWriteTx() {
    }

    /** 在显式写事务内执行带返回值的多仓储协同或行锁操作（支持同工厂重入）。 */
    public static <T> T inWriteTransaction(SqlSessionFactory sessionFactory, Supplier<T> action) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        Objects.requireNonNull(action, "action");
        Map<SqlSessionFactory, SqlSession> bound = ACTIVE_WRITE_SESSIONS.get();
        if (bound != null && bound.containsKey(sessionFactory)) {
            verifyWritableConnection(bound.get(sessionFactory));
            return action.get();
        }
        SqlSession session = sessionFactory.openSession(false);
        if (bound == null) {
            bound = new IdentityHashMap<>(2);
            ACTIVE_WRITE_SESSIONS.set(bound);
        }
        bound.put(sessionFactory, session);
        try {
            verifyWritableConnection(session);
            T result = action.get();
            session.commit();
            return result;
        } catch (RuntimeException | Error ex) {
            rollbackQuietly(session);
            throw ex;
        } finally {
            bound.remove(sessionFactory);
            if (bound.isEmpty()) {
                ACTIVE_WRITE_SESSIONS.remove();
            }
            session.close();
        }
    }

    /** 在显式写事务内执行无返回值的多仓储协同或行锁操作。 */
    public static void runInWriteTransaction(SqlSessionFactory sessionFactory, Runnable action) {
        Objects.requireNonNull(action, "action");
        inWriteTransaction(sessionFactory, () -> {
            action.run();
            return null;
        });
    }

    /** 校验当前线程对目标 {@link SqlSessionFactory} 持有活跃写事务，否则 fail-fast 抛 {@link IllegalStateException}。 */
    static SqlSession requireActiveWriteSession(SqlSessionFactory sessionFactory) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        SqlSession active = findActiveWriteSession(sessionFactory);
        if (active == null) {
            throw new IllegalStateException("FOR UPDATE 行锁查询必须在活跃写事务中执行，禁止在无事务或只读快照中调用");
        }
        verifyWritableConnection(active);
        return active;
    }

    /** 在单次 REPEATABLE_READ 一致性快照内执行只读查询（若已处于活跃写事务中则直接复用写会话）。 */
    static <T> T inReadSnapshot(SqlSessionFactory sessionFactory, Function<SqlSession, T> reader) {
        SqlSession active = findActiveWriteSession(sessionFactory);
        if (active != null) {
            return reader.apply(active);
        }
        try (SqlSession session = sessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            try {
                return reader.apply(session);
            } finally {
                session.rollback(true);
            }
        }
    }

    /** 在写事务单元中执行写入：复用外层活跃写事务，或开启独立短写事务并在异常时回滚。 */
    static <T> T inWriteUnit(SqlSessionFactory sessionFactory, Function<SqlSession, T> writer) {
        SqlSession active = findActiveWriteSession(sessionFactory);
        if (active != null) {
            verifyWritableConnection(active);
            return writer.apply(active);
        }
        try (SqlSession session = sessionFactory.openSession(false)) {
            try {
                T result = writer.apply(session);
                session.commit();
                return result;
            } catch (RuntimeException | Error ex) {
                rollbackQuietly(session);
                throw ex;
            }
        }
    }

    /** 判断当前线程是否已绑定目标会话工厂的活跃写事务。 */
    static boolean hasActiveWriteSession(SqlSessionFactory sessionFactory) {
        return findActiveWriteSession(sessionFactory) != null;
    }

    private static SqlSession findActiveWriteSession(SqlSessionFactory sessionFactory) {
        Map<SqlSessionFactory, SqlSession> bound = ACTIVE_WRITE_SESSIONS.get();
        return bound == null ? null : bound.get(sessionFactory);
    }

    private static void verifyWritableConnection(SqlSession session) {
        try {
            Connection connection = session.getConnection();
            if (connection == null || connection.isClosed()) {
                throw new IllegalStateException("活跃写事务底层 JDBC 连接已关闭或不可用");
            }
            if (connection.getAutoCommit()) {
                throw new IllegalStateException("活跃写事务禁止处于 autoCommit=true 模式，否则 FOR UPDATE 锁将立即释放");
            }
            if (connection.isReadOnly()) {
                throw new IllegalStateException("活跃写事务禁止处于 readOnly=true 只读连接上");
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("校验活跃写事务连接状态失败", ex);
        }
    }

    private static void rollbackQuietly(SqlSession session) {
        try {
            session.rollback(true);
        } catch (RuntimeException ignored) {
        }
    }
}
