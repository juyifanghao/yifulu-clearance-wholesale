package com.yifulu.market.app.mybatis.identity;

import java.io.PrintWriter;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.logging.Logger;
import javax.sql.DataSource;

/**
 * 基于标准 JDBC 动态代理的真实 SQL 执行计数器。
 *
 * <p>挂载在 {@link DataSource} 外层而非 MyBatis 插件链中，既能精确统计底层真实发往 MySQL 的每一条业务 SQL，
 * 又保持 {@code MyBatisConfigurationGuard} 零隐式拦截器校验完全不受干扰。
 */
public final class SqlCountingDataSource implements DataSource {
    private static final Set<String> EXEC_METHODS = Set.of(
            "execute", "executeQuery", "executeUpdate", "executeLargeUpdate", "executeBatch");

    private final DataSource delegate;
    private final CopyOnWriteArrayList<String> executedSqls = new CopyOnWriteArrayList<>();

    public SqlCountingDataSource(DataSource delegate) {
        this.delegate = Objects.requireNonNull(delegate, "delegate");
    }

    /** 清空已记录的 SQL 列表。 */
    public void reset() {
        executedSqls.clear();
    }

    /** 返回自上次 {@link #reset()} 以来执行的 SQL 总条数。 */
    public int count() {
        return executedSqls.size();
    }

    /** 返回已执行 SQL 文本的不可变快照。 */
    public List<String> executedSqls() {
        return List.copyOf(executedSqls);
    }

    @Override
    public Connection getConnection() throws SQLException {
        return wrapConnection(delegate.getConnection());
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        return wrapConnection(delegate.getConnection(username, password));
    }

    private Connection wrapConnection(Connection raw) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    Object result = invokeUnwrapped(raw, method, args);
                    if (result instanceof PreparedStatement ps) {
                        String sql = (args != null && args.length > 0 && args[0] instanceof String s)
                                ? s
                                : "<prepared>";
                        return wrapStatement(ps, PreparedStatement.class, sql);
                    }
                    if (result instanceof Statement stmt) {
                        return wrapStatement(stmt, Statement.class, "<statement>");
                    }
                    return result;
                });
    }

    private Object wrapStatement(Statement raw, Class<?> iface, String preparedSql) {
        return Proxy.newProxyInstance(
                iface.getClassLoader(),
                new Class<?>[]{iface},
                (proxy, method, args) -> {
                    if (EXEC_METHODS.contains(method.getName())) {
                        String sql = (args != null && args.length > 0 && args[0] instanceof String s)
                                ? s
                                : preparedSql;
                        executedSqls.add(sql.replaceAll("\\s+", " ").strip());
                    }
                    return invokeUnwrapped(raw, method, args);
                });
    }

    private static Object invokeUnwrapped(Object target, Method method, Object[] args) throws Throwable {
        try {
            return method.invoke(target, args);
        } catch (InvocationTargetException ex) {
            throw ex.getTargetException();
        }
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
    public Logger getParentLogger() {
        try {
            return delegate.getParentLogger();
        } catch (Exception ex) {
            return Logger.getLogger(SqlCountingDataSource.class.getName());
        }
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
}
