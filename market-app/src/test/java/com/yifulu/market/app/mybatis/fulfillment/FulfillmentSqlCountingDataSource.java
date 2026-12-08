package com.yifulu.market.app.mybatis.fulfillment;

import java.io.PrintWriter;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.sql.Statement;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Logger;
import javax.sql.DataSource;

/**
 * 履约/售后/发票测试专用的轻量 JDBC SQL 执行计数数据源包装器。
 *
 * <p>通过 JDK 动态代理统计真实执行的 {@code Statement}/{@code PreparedStatement} SQL 条数，
 * 用于在真实 MySQL 集成测试中精确断言单次游标分页与 O(1) 唯一查重仅执行 1 条 SQL，
 * 同时避免跨 PR-3A（{@code merchant} 包）测试夹具依赖导致文件重叠。
 */
public final class FulfillmentSqlCountingDataSource implements DataSource {
    private static final Set<String> EXECUTE_METHODS = Set.of(
            "execute",
            "executeQuery",
            "executeUpdate",
            "executeLargeUpdate",
            "executeBatch",
            "executeLargeBatch");

    private final DataSource delegate;
    private final AtomicInteger executedSqlCount = new AtomicInteger();

    public FulfillmentSqlCountingDataSource(DataSource delegate) {
        this.delegate = Objects.requireNonNull(delegate, "delegate");
    }

    /** 重置已统计的 SQL 执行计数。 */
    public void resetCount() {
        executedSqlCount.set(0);
    }

    /** 读取当前已执行的 SQL 条数。 */
    public int executedSqlCount() {
        return executedSqlCount.get();
    }

    @Override
    public Connection getConnection() throws SQLException {
        return wrapConnection(delegate.getConnection());
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        return wrapConnection(delegate.getConnection(username, password));
    }

    @Override
    public PrintWriter getLogWriter() throws SQLException {
        return delegate.getLogWriter();
    }

    @Override
    public void setLogWriter(PrintWriter out) throws SQLException {
        delegate.setLogWriter(out);
    }

    @Override
    public void setLoginTimeout(int seconds) throws SQLException {
        delegate.setLoginTimeout(seconds);
    }

    @Override
    public int getLoginTimeout() throws SQLException {
        return delegate.getLoginTimeout();
    }

    @Override
    public Logger getParentLogger() throws SQLFeatureNotSupportedException {
        return delegate.getParentLogger();
    }

    @Override
    public <T> T unwrap(Class<T> iface) throws SQLException {
        if (iface.isInstance(this)) {
            return iface.cast(this);
        }
        return delegate.unwrap(iface);
    }

    @Override
    public boolean isWrapperFor(Class<?> iface) throws SQLException {
        return iface.isInstance(this) || delegate.isWrapperFor(iface);
    }

    private Connection wrapConnection(Connection rawConnection) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    Object result = invoke(rawConnection, method, args);
                    if (result instanceof PreparedStatement prepared) {
                        return wrapStatement(prepared, PreparedStatement.class);
                    }
                    if (result instanceof Statement statement) {
                        return wrapStatement(statement, Statement.class);
                    }
                    return result;
                });
    }

    private Object wrapStatement(Statement rawStatement, Class<?> iface) {
        return Proxy.newProxyInstance(
                iface.getClassLoader(),
                new Class<?>[]{iface},
                (proxy, method, args) -> {
                    if (EXECUTE_METHODS.contains(method.getName())) {
                        executedSqlCount.incrementAndGet();
                    }
                    return invoke(rawStatement, method, args);
                });
    }

    private static Object invoke(Object target, java.lang.reflect.Method method, Object[] args) throws Throwable {
        try {
            return method.invoke(target, args);
        } catch (InvocationTargetException ex) {
            throw ex.getTargetException();
        }
    }
}
