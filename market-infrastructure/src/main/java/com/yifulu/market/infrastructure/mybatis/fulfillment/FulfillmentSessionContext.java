package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.function.Supplier;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.TransactionIsolationLevel;

/**
 * 履约、售后与发票关系型仓储的受控事务会话上下文。
 *
 * <p>设计约束：
 * <ul>
 *   <li>当调用方显式通过 {@link #inTransaction(SqlSessionFactory, Supplier)} 或
 *       {@link #withSession(SqlSessionFactory, SqlSession, Supplier)} 绑定事务会话时，
 *       同一线程内仓储的普通只读、{@code FOR UPDATE} 当前读与写入自动复用该 {@link SqlSession}，
 *       保证跨聚合与主子表锁生命周期严格受控于外层事务；</li>
 *   <li>当独立调用仓储方法（无外层事务绑定）时，所有只读查询均在单次
 *       {@code openSession(TransactionIsolationLevel.REPEATABLE_READ)} 内完成主子表一致快照读取，
 *       并于 {@code finally} 执行 {@code session.rollback(true)} 释放只读事务。</li>
 * </ul>
 */
public final class FulfillmentSessionContext {
    private static final ThreadLocal<Map<SqlSessionFactory, SqlSession>> ACTIVE_SESSIONS = new ThreadLocal<>();

    private FulfillmentSessionContext() {
    }

    /** 在独立 {@code REPEATABLE READ} 事务内执行回调，正常返回即提交，抛出异常则回滚。 */
    public static <T> T inTransaction(SqlSessionFactory sessionFactory, Supplier<T> action) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        Objects.requireNonNull(action, "action");
        if (currentSession(sessionFactory) != null) {
            return action.get();
        }
        try (SqlSession session = sessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            return executeBoundTransaction(sessionFactory, session, action);
        }
    }

    /** 在指定已有 {@link SqlSession} 上绑定线程作用域执行回调，不擅自提交或关闭外部会话。 */
    public static <T> T withSession(SqlSessionFactory sessionFactory, SqlSession session, Supplier<T> action) {
        Objects.requireNonNull(sessionFactory, "sessionFactory");
        Objects.requireNonNull(session, "session");
        Objects.requireNonNull(action, "action");
        Map<SqlSessionFactory, SqlSession> map = ACTIVE_SESSIONS.get();
        boolean created = map == null;
        if (created) {
            map = new IdentityHashMap<>(2);
            ACTIVE_SESSIONS.set(map);
        }
        SqlSession previous = map.put(sessionFactory, session);
        try {
            return action.get();
        } finally {
            restoreBinding(map, sessionFactory, previous, created);
        }
    }

    /** 在单次 {@code REPEATABLE READ} 一致快照（或已有外层事务）内执行只读操作。 */
    static <T> T readInSnapshot(SqlSessionFactory sessionFactory, Function<SqlSession, T> reader) {
        SqlSession active = currentSession(sessionFactory);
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

    /** 在事务（或已有外层事务）内执行写入操作，并统一执行受控 SQL 异常翻译。 */
    static <T> T writeInTransaction(
            SqlSessionFactory sessionFactory,
            Function<SqlSession, T> writer,
            Function<RuntimeException, RuntimeException> errorTranslator) {
        SqlSession active = currentSession(sessionFactory);
        if (active != null) {
            try {
                return writer.apply(active);
            } catch (RuntimeException ex) {
                throw errorTranslator.apply(ex);
            }
        }
        try (SqlSession session = sessionFactory.openSession(TransactionIsolationLevel.REPEATABLE_READ)) {
            try {
                T result = writer.apply(session);
                session.commit();
                return result;
            } catch (RuntimeException ex) {
                session.rollback(true);
                throw errorTranslator.apply(ex);
            }
        }
    }

    private static <T> T executeBoundTransaction(
            SqlSessionFactory sessionFactory, SqlSession session, Supplier<T> action) {
        try {
            T result = withSession(sessionFactory, session, action);
            session.commit();
            return result;
        } catch (RuntimeException | Error ex) {
            session.rollback(true);
            throw ex;
        }
    }

    private static SqlSession currentSession(SqlSessionFactory sessionFactory) {
        Map<SqlSessionFactory, SqlSession> map = ACTIVE_SESSIONS.get();
        return map == null ? null : map.get(sessionFactory);
    }

    private static void restoreBinding(
            Map<SqlSessionFactory, SqlSession> map,
            SqlSessionFactory sessionFactory,
            SqlSession previous,
            boolean created) {
        if (previous != null) {
            map.put(sessionFactory, previous);
            return;
        }
        map.remove(sessionFactory);
        if (created || map.isEmpty()) {
            ACTIVE_SESSIONS.remove();
        }
    }
}
