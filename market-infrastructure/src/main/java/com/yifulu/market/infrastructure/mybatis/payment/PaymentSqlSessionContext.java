package com.yifulu.market.infrastructure.mybatis.payment;

import java.util.IdentityHashMap;
import java.util.Objects;
import java.util.function.Function;
import java.util.function.Supplier;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.TransactionIsolationLevel;

/**
 * 资金域受控原生 MyBatis 事务与单快照会话协调器（零 Spring 依赖）。
 *
 * <p>支持两种使用方式：
 * <ul>
 *   <li>调用方显式通过 {@link #inTransaction(SqlSessionFactory, Supplier)} 开启 {@code REPEATABLE_READ} 事务，
 *       使 {@code findByIdForUpdate} 获取的 InnoDB 悲观行锁持续至同一事务内更新提交或回滚；</li>
 *   <li>独立调用仓储方法时，自动按读快照（{@code REPEATABLE_READ} + {@code finally { rollback(true) }}）或
 *       独立事务执行并及时关闭会话，不泄漏连接或未提交事务。</li>
 * </ul>
 */
public final class PaymentSqlSessionContext {
    private static final ThreadLocal<IdentityHashMap<SqlSessionFactory, SqlSession>> ACTIVE_SESSIONS = new ThreadLocal<>();

    private PaymentSqlSessionContext() {
    }

    /** 在显式 REPEATABLE_READ 事务中执行多步仓储读写操作（正常返回即提交，异常即回滚）。 */
    public static <T> T inTransaction(SqlSessionFactory sessionFactory, Supplier<T> action) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        Objects.requireNonNull(action, "action");
        if (currentSession(sessionFactory) != null) {
            throw new IllegalStateException("当前线程已绑定该 SqlSessionFactory 的活跃事务会话，禁止重复开启嵌套事务");
        }
        try (SqlSession session = sessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            bind(sessionFactory, session);
            try {
                T result = action.get();
                session.commit();
                return result;
            } catch (Throwable ex) {
                session.rollback(true);
                throw ex;
            } finally {
                unbind(sessionFactory);
            }
        }
    }

    /** 在显式 REPEATABLE_READ 事务中执行无返回值操作。 */
    public static void inTransactionVoid(SqlSessionFactory sessionFactory, Runnable action) {
        Objects.requireNonNull(action, "action");
        inTransaction(sessionFactory, () -> {
            action.run();
            return null;
        });
    }

    /** 在显式只读 REPEATABLE_READ 快照中执行多次查询，结束时强制回滚并关闭会话。 */
    public static <T> T inReadOnlySnapshot(SqlSessionFactory sessionFactory, Supplier<T> action) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        Objects.requireNonNull(action, "action");
        if (currentSession(sessionFactory) != null) {
            return action.get();
        }
        try (SqlSession session = sessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            bind(sessionFactory, session);
            try {
                return action.get();
            } finally {
                try {
                    session.rollback(true);
                } finally {
                    unbind(sessionFactory);
                }
            }
        }
    }

    static SqlSession currentSession(SqlSessionFactory sessionFactory) {
        IdentityHashMap<SqlSessionFactory, SqlSession> map = ACTIVE_SESSIONS.get();
        return map == null ? null : map.get(sessionFactory);
    }

    /** 单条只读查询：若外层已绑定事务则复用外层会话，否则以自动提交会话执行。 */
    static <T> T executeSingleRead(SqlSessionFactory sessionFactory, Function<SqlSession, T> action) {
        SqlSession existing = currentSession(sessionFactory);
        if (existing != null) {
            return action.apply(existing);
        }
        try (SqlSession session = sessionFactory.openSession(true)) {
            return action.apply(session);
        }
    }

    /** 多条只读查询或当前读：复用外层会话，或在单次 REPEATABLE_READ 快照内完成并于 finally 强制回滚。 */
    static <T> T executeReadSnapshot(SqlSessionFactory sessionFactory, Function<SqlSession, T> action) {
        SqlSession existing = currentSession(sessionFactory);
        if (existing != null) {
            return action.apply(existing);
        }
        try (SqlSession session = sessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            try {
                return action.apply(session);
            } finally {
                session.rollback(true);
            }
        }
    }

    /** 写入操作：复用外层事务（由外层统一提交/回滚），否则开启独立 REPEATABLE_READ 事务提交。 */
    static <T> T executeWrite(SqlSessionFactory sessionFactory, Function<SqlSession, T> action) {
        SqlSession existing = currentSession(sessionFactory);
        if (existing != null) {
            return action.apply(existing);
        }
        try (SqlSession session = sessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            try {
                T result = action.apply(session);
                session.commit();
                return result;
            } catch (Throwable ex) {
                session.rollback(true);
                throw ex;
            }
        }
    }

    private static void bind(SqlSessionFactory sessionFactory, SqlSession session) {
        IdentityHashMap<SqlSessionFactory, SqlSession> map = ACTIVE_SESSIONS.get();
        if (map == null) {
            map = new IdentityHashMap<>(2);
            ACTIVE_SESSIONS.set(map);
        }
        map.put(sessionFactory, session);
    }

    private static void unbind(SqlSessionFactory sessionFactory) {
        IdentityHashMap<SqlSessionFactory, SqlSession> map = ACTIVE_SESSIONS.get();
        if (map == null) {
            return;
        }
        map.remove(sessionFactory);
        if (map.isEmpty()) {
            ACTIVE_SESSIONS.remove();
        }
    }
}
