package com.yifulu.market.infrastructure.mybatis.engine;

import java.sql.Connection;
import java.util.Objects;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.ExecutorType;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.TransactionIsolationLevel;

/**
 * 线程事务绑定型 {@link SqlSessionFactory} 适配器。
 *
 * <p>当当前线程正处于 {@link MyBatisRelationalUnitOfWork} 开启的写事务或只读快照内时，
 * 所有领域子仓储调用 {@code openSession(...)} 均复用同一个底层 {@link SqlSession}（经
 * {@link NonClosingSqlSession} 屏蔽内部提前提交/关闭），从而实现跨 38 个聚合的严格单事务原子性与
 * 单快照一致性读；无绑定时透传给真实会话工厂。
 */
final class TransactionBoundSqlSessionFactory implements SqlSessionFactory {
    private final SqlSessionFactory delegate;
    private final ThreadLocal<SqlSession> boundSession = new ThreadLocal<>();

    TransactionBoundSqlSessionFactory(SqlSessionFactory delegate) {
        this.delegate = Objects.requireNonNull(delegate, "delegate");
    }

    void bind(SqlSession session) {
        boundSession.set(Objects.requireNonNull(session, "session"));
    }

    void unbind() {
        boundSession.remove();
    }

    SqlSession currentBoundOrNull() {
        return boundSession.get();
    }

    private SqlSession resolveOrOpen(java.util.function.Supplier<SqlSession> opener) {
        SqlSession active = boundSession.get();
        if (active != null) {
            return new NonClosingSqlSession(active);
        }
        return opener.get();
    }

    @Override
    public SqlSession openSession() {
        return resolveOrOpen(delegate::openSession);
    }

    @Override
    public SqlSession openSession(boolean autoCommit) {
        return resolveOrOpen(() -> delegate.openSession(autoCommit));
    }

    @Override
    public SqlSession openSession(Connection connection) {
        return resolveOrOpen(() -> delegate.openSession(connection));
    }

    @Override
    public SqlSession openSession(TransactionIsolationLevel level) {
        return resolveOrOpen(() -> delegate.openSession(level));
    }

    @Override
    public SqlSession openSession(ExecutorType execType) {
        return resolveOrOpen(() -> delegate.openSession(execType));
    }

    @Override
    public SqlSession openSession(ExecutorType execType, boolean autoCommit) {
        return resolveOrOpen(() -> delegate.openSession(execType, autoCommit));
    }

    @Override
    public SqlSession openSession(ExecutorType execType, TransactionIsolationLevel level) {
        return resolveOrOpen(() -> delegate.openSession(execType, level));
    }

    @Override
    public SqlSession openSession(ExecutorType execType, Connection connection) {
        return resolveOrOpen(() -> delegate.openSession(execType, connection));
    }

    @Override
    public Configuration getConfiguration() {
        return delegate.getConfiguration();
    }
}
