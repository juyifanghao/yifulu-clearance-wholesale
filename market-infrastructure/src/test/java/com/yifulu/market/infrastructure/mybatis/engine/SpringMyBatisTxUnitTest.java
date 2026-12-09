package com.yifulu.market.infrastructure.mybatis.engine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.MyBatisConfigurationGuard;
import com.yifulu.market.infrastructure.mybatis.SpringMyBatisTx;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.apache.ibatis.session.LocalCacheScope;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.jdbc.datasource.DataSourceUtils;

/**
 * Spring 原生事务（{@link org.springframework.jdbc.datasource.DataSourceTransactionManager} +
 * {@link org.springframework.transaction.support.TransactionTemplate}）与
 * {@link org.mybatis.spring.SqlSessionTemplate} 底座单元测试。
 */
class SpringMyBatisTxUnitTest {
    private static final String AES_KEY_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";

    @Test
    void buildSpringSessionFactoryEnforcesGuardAndSpringManagedTransactionFactory() {
        var fakeDb = new FakeJdbcDataSource();
        SqlSessionFactory factory = MyBatisConfigurationGuard.buildSpringSessionFactory(
                fakeDb.dataSource(), RelationalEngineMappers.allMappers());

        MyBatisConfigurationGuard.verify(factory);
        assertFalse(factory.getConfiguration().isCacheEnabled());
        assertEquals(LocalCacheScope.STATEMENT, factory.getConfiguration().getLocalCacheScope());
        assertTrue(factory.getConfiguration().isMapUnderscoreToCamelCase());
        assertInstanceOf(
                SpringManagedTransactionFactory.class,
                factory.getConfiguration().getEnvironment().getTransactionFactory());
    }

    @Test
    void springMyBatisTxRejectsJdbcTransactionFactoryAndGuardsForUpdateOutsideWriteTx() {
        var fakeDb = new FakeJdbcDataSource();
        SqlSessionFactory jdbcFactory = MyBatisConfigurationGuard.buildGuardedSessionFactory(
                fakeDb.dataSource(), List.of());
        assertThrows(IllegalArgumentException.class, () -> SpringMyBatisTx.of(jdbcFactory));

        SpringMyBatisTx tx = SpringMyBatisTx.from(fakeDb.dataSource(), List.of());
        assertThrows(IllegalStateException.class, tx::requireActiveWriteSession);
        assertThrows(IllegalStateException.class, () -> tx.executeInReadSnapshot(tx::requireActiveWriteSession));
        assertThrows(IllegalStateException.class, () -> tx.executeInReadSnapshot(
                () -> tx.executeInWriteTransaction(() -> "forbidden")));
    }

    @Test
    void unitOfWorkSharesExactSpringConnectionAndEnforcesIsolationReadOnlyAndRollback() {
        var fakeDb = new FakeJdbcDataSource();
        DataSource dataSource = fakeDb.dataSource();
        MyBatisRelationalUnitOfWork uow = newUnitOfWork(dataSource);
        var independentMapperTemplate = new org.mybatis.spring.SqlSessionTemplate(uow.sessionFactory());

        Connection[] connections = new Connection[3];
        String writeResult = uow.transact(tx -> {
            connections[0] = DataSourceUtils.getConnection(dataSource);
            connections[1] = uow.sqlSessionTemplate().getConnection();
            connections[2] = independentMapperTemplate.getConnection();
            return "ok";
        });
        assertEquals("ok", writeResult);
        assertSame(connections[0], connections[1], "UoW 与共享 SqlSessionTemplate 必须共享同一事务 JDBC 连接");
        assertSame(connections[0], connections[2], "UoW 与独立原生 SqlSessionTemplate/@Mapper 必须共享同一事务 JDBC 连接");
        assertEquals(1, fakeDb.openedConnections.size());
        FakeConnection writeConn = fakeDb.openedConnections.get(0);
        assertEquals(Connection.TRANSACTION_READ_COMMITTED, writeConn.txIsolationDuringWork);
        assertFalse(writeConn.readOnlyDuringWork);
        assertEquals(1, writeConn.commits);
        assertEquals(0, writeConn.rollbacks);

        String readResult = uow.readOnly(tx -> {
            assertThrows(UnsupportedOperationException.class, () -> ((com.yifulu.market.domain.shared.Repository) tx)
                    .findForUpdate(
                            com.yifulu.market.domain.inventory.model.aggregate.InventoryItem.class, "inv_1"));
            return "snapshot";
        });
        assertEquals("snapshot", readResult);
        assertEquals(2, fakeDb.openedConnections.size());
        FakeConnection readConn = fakeDb.openedConnections.get(1);
        assertEquals(Connection.TRANSACTION_REPEATABLE_READ, readConn.txIsolationDuringWork);
        assertTrue(readConn.readOnlyDuringWork);
        assertFalse(readConn.readOnly, "退出只读快照后必须复位 readOnly=false");
        assertEquals(0, readConn.commits);
        assertEquals(1, readConn.rollbacks);
    }

    @Test
    void unitOfWorkRetriesDeadlock1213UpToThreeTimesAndStopsWhenCleanupFails() {
        var fakeDb = new FakeJdbcDataSource();
        MyBatisRelationalUnitOfWork uow = newUnitOfWork(fakeDb.dataSource());

        // 1) 前 2 次遇到 1213 死锁，第 3 次成功
        AtomicInteger attempts = new AtomicInteger();
        String recovered = uow.transact(tx -> {
            if (attempts.incrementAndGet() < 3) {
                throw new RuntimeException(new SQLException("Deadlock found", "40001", 1213));
            }
            return "recovered";
        });
        assertEquals("recovered", recovered);
        assertEquals(3, attempts.get());

        // 2) 连续 3 次 1213 死锁耗尽重试后抛 DatabaseRetryableConflict
        AtomicInteger exhaustedAttempts = new AtomicInteger();
        DatabaseRetryableConflict exhausted = assertThrows(DatabaseRetryableConflict.class, () -> uow.transact(tx -> {
            exhaustedAttempts.incrementAndGet();
            throw new RuntimeException(new SQLException("Deadlock found", "40001", 1213));
        }));
        assertEquals(3, exhaustedAttempts.get());
        assertEquals(3, exhausted.attempts());
        assertEquals(0, exhausted.cleanupFailures());

        // 3) 1213 死锁伴随回滚/清理异常（cleanupFailures > 0）时严禁重试
        fakeDb.failRollback = true;
        AtomicInteger dirtyRollbackAttempts = new AtomicInteger();
        DatabaseRetryableConflict blocked = assertThrows(DatabaseRetryableConflict.class, () -> uow.transact(tx -> {
            dirtyRollbackAttempts.incrementAndGet();
            throw new RuntimeException(new SQLException("Deadlock found", "40001", 1213));
        }));
        assertEquals(1, dirtyRollbackAttempts.get(), "存在回滚清理异常时不得再次重试");
        assertEquals(1, blocked.attempts());
        assertTrue(blocked.cleanupFailures() >= 1);
    }

    @Test
    void unitOfWorkTranslatesLockTimeoutConstraintViolationAndUncertainCommit() {
        var fakeDb = new FakeJdbcDataSource();
        MyBatisRelationalUnitOfWork uow = newUnitOfWork(fakeDb.dataSource());

        // 1205 锁等待超时不重试，直接翻译为 DatabaseRetryableConflict
        AtomicInteger lockTimeoutAttempts = new AtomicInteger();
        DatabaseRetryableConflict timeout = assertThrows(DatabaseRetryableConflict.class, () -> uow.transact(tx -> {
            lockTimeoutAttempts.incrementAndGet();
            throw new RuntimeException(new SQLException("Lock wait timeout", "41000", 1205));
        }));
        assertEquals(1, lockTimeoutAttempts.get());
        assertEquals(1205, assertInstanceOf(SQLException.class, timeout.getCause()).getErrorCode());

        // SQLState 23* 约束冲突翻译为 DATABASE_CONSTRAINT_CONFLICT
        BusinessException constraint = assertThrows(BusinessException.class, () -> uow.transact(tx -> {
            throw new RuntimeException(new SQLException("Duplicate entry", "23000", 1062));
        }));
        assertEquals(CommonErrorCode.DATABASE_CONSTRAINT_CONFLICT.code(), constraint.code());

        // 提交通信中断（08006）翻译为提交结果不确定异常
        fakeDb.failCommit = new SQLException("Communications link failure", "08006");
        IllegalStateException uncertain = assertThrows(
                IllegalStateException.class, () -> uow.transact(tx -> "commit-lost"));
        assertEquals("数据库事务提交结果不确定", uncertain.getMessage());
    }

    private static MyBatisRelationalUnitOfWork newUnitOfWork(DataSource dataSource) {
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        return new MyBatisRelationalUnitOfWork(
                dataSource, new FieldCryptoSupport(cipher, hasher), cipher, true, Clock.systemUTC(), null);
    }

    private static final class FakeJdbcDataSource {
        final List<FakeConnection> openedConnections = new ArrayList<>();
        boolean failRollback;
        SQLException failCommit;

        DataSource dataSource() {
            return (DataSource) Proxy.newProxyInstance(
                    DataSource.class.getClassLoader(),
                    new Class<?>[]{DataSource.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "equals" -> proxy == args[0];
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "toString" -> "FakeJdbcDataSource";
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        if ("getConnection".equals(method.getName())) {
                            FakeConnection state = new FakeConnection(failRollback, failCommit);
                            openedConnections.add(state);
                            return state.proxy();
                        }
                        throw new UnsupportedOperationException("DataSource." + method.getName());
                    });
        }
    }

    private static final class FakeConnection {
        private final boolean failRollback;
        private final SQLException failCommit;
        boolean autoCommit = true;
        boolean readOnly = false;
        int isolation = Connection.TRANSACTION_REPEATABLE_READ;
        boolean readOnlyDuringWork;
        int txIsolationDuringWork = -1;
        int commits;
        int rollbacks;
        boolean closed;

        FakeConnection(boolean failRollback, SQLException failCommit) {
            this.failRollback = failRollback;
            this.failCommit = failCommit;
        }

        Connection proxy() {
            return (Connection) Proxy.newProxyInstance(
                    Connection.class.getClassLoader(),
                    new Class<?>[]{Connection.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "equals" -> proxy == args[0];
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "toString" -> "FakeConnection";
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        return switch (method.getName()) {
                            case "getAutoCommit" -> autoCommit;
                            case "setAutoCommit" -> {
                                autoCommit = (Boolean) args[0];
                                if (!autoCommit) {
                                    readOnlyDuringWork = readOnly;
                                    txIsolationDuringWork = isolation;
                                }
                                yield null;
                            }
                            case "isReadOnly" -> readOnly;
                            case "setReadOnly" -> {
                                readOnly = (Boolean) args[0];
                                yield null;
                            }
                            case "getTransactionIsolation" -> isolation;
                            case "setTransactionIsolation" -> {
                                isolation = (Integer) args[0];
                                yield null;
                            }
                            case "commit" -> {
                                if (failCommit != null) {
                                    throw failCommit;
                                }
                                commits++;
                                yield null;
                            }
                            case "rollback" -> {
                                if (failRollback) {
                                    throw new SQLException("Synthetic rollback failure", "08006");
                                }
                                rollbacks++;
                                yield null;
                            }
                            case "close" -> {
                                closed = true;
                                yield null;
                            }
                            case "isClosed" -> closed;
                            case "isValid" -> !closed;
                            default -> throw new UnsupportedOperationException("Connection." + method.getName());
                        };
                    });
        }
    }
}
