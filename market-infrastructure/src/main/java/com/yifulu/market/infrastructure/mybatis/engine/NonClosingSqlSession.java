package com.yifulu.market.infrastructure.mybatis.engine;

import java.sql.Connection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.apache.ibatis.cursor.Cursor;
import org.apache.ibatis.executor.BatchResult;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.ResultHandler;
import org.apache.ibatis.session.RowBounds;
import org.apache.ibatis.session.SqlSession;

/**
 * 事务共享只借用不关闭的 {@link SqlSession} 代理。
 *
 * <p>当各领域 MyBatis 仓储在 {@link MyBatisRelationalUnitOfWork} 统一开启的事务中协作时，
 * 屏蔽子仓储内部的 {@code commit}/{@code rollback}/{@code close}，由外层工作单元统一控制原子提交与回滚。
 */
final class NonClosingSqlSession implements SqlSession {
    private final SqlSession delegate;

    NonClosingSqlSession(SqlSession delegate) {
        this.delegate = Objects.requireNonNull(delegate, "delegate");
    }

    @Override
    public <T> T selectOne(String statement) {
        return delegate.selectOne(statement);
    }

    @Override
    public <T> T selectOne(String statement, Object parameter) {
        return delegate.selectOne(statement, parameter);
    }

    @Override
    public <E> List<E> selectList(String statement) {
        return delegate.selectList(statement);
    }

    @Override
    public <E> List<E> selectList(String statement, Object parameter) {
        return delegate.selectList(statement, parameter);
    }

    @Override
    public <E> List<E> selectList(String statement, Object parameter, RowBounds rowBounds) {
        return delegate.selectList(statement, parameter, rowBounds);
    }

    @Override
    public <K, V> Map<K, V> selectMap(String statement, String mapKey) {
        return delegate.selectMap(statement, mapKey);
    }

    @Override
    public <K, V> Map<K, V> selectMap(String statement, Object parameter, String mapKey) {
        return delegate.selectMap(statement, parameter, mapKey);
    }

    @Override
    public <K, V> Map<K, V> selectMap(String statement, Object parameter, String mapKey, RowBounds rowBounds) {
        return delegate.selectMap(statement, parameter, mapKey, rowBounds);
    }

    @Override
    public <T> Cursor<T> selectCursor(String statement) {
        return delegate.selectCursor(statement);
    }

    @Override
    public <T> Cursor<T> selectCursor(String statement, Object parameter) {
        return delegate.selectCursor(statement, parameter);
    }

    @Override
    public <T> Cursor<T> selectCursor(String statement, Object parameter, RowBounds rowBounds) {
        return delegate.selectCursor(statement, parameter, rowBounds);
    }

    @Override
    public void select(String statement, Object parameter, ResultHandler handler) {
        delegate.select(statement, parameter, handler);
    }

    @Override
    public void select(String statement, ResultHandler handler) {
        delegate.select(statement, handler);
    }

    @Override
    public void select(String statement, Object parameter, RowBounds rowBounds, ResultHandler handler) {
        delegate.select(statement, parameter, rowBounds, handler);
    }

    @Override
    public int insert(String statement) {
        return delegate.insert(statement);
    }

    @Override
    public int insert(String statement, Object parameter) {
        return delegate.insert(statement, parameter);
    }

    @Override
    public int update(String statement) {
        return delegate.update(statement);
    }

    @Override
    public int update(String statement, Object parameter) {
        return delegate.update(statement, parameter);
    }

    @Override
    public int delete(String statement) {
        return delegate.delete(statement);
    }

    @Override
    public int delete(String statement, Object parameter) {
        return delegate.delete(statement, parameter);
    }

    @Override
    public void commit() {
        // 由外层 MyBatisRelationalUnitOfWork 统一提交
    }

    @Override
    public void commit(boolean force) {
        // 由外层 MyBatisRelationalUnitOfWork 统一提交
    }

    @Override
    public void rollback() {
        // 由外层 MyBatisRelationalUnitOfWork 统一回滚
    }

    @Override
    public void rollback(boolean force) {
        // 由外层 MyBatisRelationalUnitOfWork 统一回滚
    }

    @Override
    public List<BatchResult> flushStatements() {
        return delegate.flushStatements();
    }

    @Override
    public void close() {
        // 由外层 MyBatisRelationalUnitOfWork 统一关闭会话
    }

    @Override
    public void clearCache() {
        delegate.clearCache();
    }

    @Override
    public Configuration getConfiguration() {
        return delegate.getConfiguration();
    }

    @Override
    public <T> T getMapper(Class<T> type) {
        return delegate.getMapper(type);
    }

    @Override
    public Connection getConnection() {
        return delegate.getConnection();
    }
}
