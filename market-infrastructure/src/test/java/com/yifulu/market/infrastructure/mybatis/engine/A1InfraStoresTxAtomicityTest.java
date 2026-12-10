package com.yifulu.market.infrastructure.mybatis.engine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.identity.adapter.repository.UserRoleStore;
import com.yifulu.market.domain.identity.adapter.repository.UserSessionStore;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.operations.adapter.repository.AuditLogStore;
import com.yifulu.market.domain.operations.adapter.repository.EvidenceStore;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.operations.model.aggregate.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.crypto.FieldCryptoErrorCode;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.mybatis.FieldCryptoSupport;
import com.yifulu.market.infrastructure.mybatis.identity.MyBatisUserSessionStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisAuditLogStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisEvidenceStore;
import com.yifulu.market.infrastructure.mybatis.operations.MyBatisInboxStore;
import com.yifulu.market.infrastructure.mybatis.operations.ReviewRecordDao;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionTemplate;

/**
 * 5 张 A1 纯基础设施表（{@code audit_log}、{@code inbox_entry}、{@code evidence}、
 * {@code review_record}、{@code user_session}）直连 Spring {@link SqlSessionTemplate} 后的
 * 同连接事务原子回滚/提交、只读事务写守卫、Inbox 单条幂等去重、ReviewRecord AAD 加密轮换与
 * Evidence 唯一键翻译单元测试（基于可回滚内存伪 JDBC 数据源，不冒充真实 MySQL 集成测试）。
 */
class A1InfraStoresTxAtomicityTest {
    private static final String AES_KEY_1_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String AES_KEY_2_HEX = "fedcba9876543210fedcba987654321000112233445566778899aabbccddeeff";
    private static final String HMAC_KEY_HEX = "aa55aa55aa55aa55aa55aa55aa55aa5500112233445566778899aabbccddeeff";
    private static final Instant NOW = Instant.parse("2026-12-09T08:00:00Z");
    private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

    @Test
    void businessWriteAndA1InfraStoresRollbackAndCommitAtomicallyOnExactSameConnection() {
        var db = new TransactionalFakeJdbcDb();
        MyBatisRelationalUnitOfWork uow = newUnitOfWork(db.dataSource(), AES_KEY_1_HEX, "k1");
        // 模拟 Spring DI 独立注入：A1 Store 仅依赖共享 SqlSessionTemplate，不绕行通用 Repository
        SqlSessionTemplate sharedTemplate = uow.sqlSessionTemplate();
        AuditLogStore auditStore = new MyBatisAuditLogStore(sharedTemplate);
        UserSessionStore sessionStore = new MyBatisUserSessionStore(sharedTemplate, FIXED_CLOCK);

        AuditEntry audit = new AuditEntry(
                "aud_atomic_1", 0L, "u_1", "m_1", "SessionLogin", "UserAccount", "u_1", "rk_atomic_1", NOW);
        Session session = new Session("tok_hash_atomic_1", 0L, "u_1", NOW.plusSeconds(3600), false);

        // 1) 同事务内聚合表 scheduler_lease + audit_log + user_session 依次写入后抛异常 -> 必须同连接原子回滚
        SchedulerLease leaseRollback = new SchedulerLease("job_atomic_rb", 0L, "holder_1", NOW.plusSeconds(60), NOW);
        IllegalStateException boom = assertThrows(IllegalStateException.class, () -> uow.transact(tx -> {
            tx.save(leaseRollback, -1L);
            auditStore.append(audit);
            sessionStore.insert(session);
            throw new IllegalStateException("SIMULATED_TX_FAILURE");
        }));
        assertEquals("SIMULATED_TX_FAILURE", boom.getMessage());

        assertEquals(1, db.openedConnections.size(), "整笔写事务只能开启 1 条 JDBC 连接");
        FakeConnection rollbackConn = db.openedConnections.get(0);
        assertEquals(0, rollbackConn.commits);
        assertEquals(1, rollbackConn.rollbacks);
        assertEquals(3, db.executedOnConnection.get(rollbackConn).size());
        assertTrue(db.committedSchedulerLeases.isEmpty(), "业务表 scheduler_lease 必须随异常原子回滚");
        assertTrue(db.committedAuditLogs.isEmpty(), "audit_log 必须随异常原子回滚");
        assertTrue(db.committedUserSessions.isEmpty(), "user_session 必须随异常原子回滚");

        // 2) 同组合不抛异常 -> 单连接原子提交，三张表同时持久可见
        SchedulerLease leaseCommit = new SchedulerLease("job_atomic_ok", 0L, "holder_1", NOW.plusSeconds(60), NOW);
        uow.transact(tx -> {
            tx.save(leaseCommit, -1L);
            auditStore.append(audit);
            sessionStore.insert(session);
            return null;
        });
        assertEquals(2, db.openedConnections.size());
        FakeConnection commitConn = db.openedConnections.get(1);
        assertEquals(1, commitConn.commits);
        assertEquals(0, commitConn.rollbacks);
        assertEquals(1, db.committedSchedulerLeases.size());
        assertEquals(1, db.committedAuditLogs.size());
        assertEquals(1, db.committedUserSessions.size());
        assertEquals(audit, auditStore.findById("aud_atomic_1").orElseThrow());
        assertEquals(session, sessionStore.findById("tok_hash_atomic_1").orElseThrow());

        // 3) 直接无乐观锁 revokeById 与聚合写入同事务回滚/提交验证
        SchedulerLease leaseRevokeRb = new SchedulerLease("job_revoke_rb", 0L, "holder_2", NOW.plusSeconds(60), NOW);
        assertThrows(IllegalStateException.class, () -> uow.transact(tx -> {
            tx.save(leaseRevokeRb, -1L);
            assertTrue(sessionStore.revokeById("tok_hash_atomic_1"));
            throw new IllegalStateException("SIMULATED_REVOKE_FAILURE");
        }));
        assertFalse(sessionStore.findById("tok_hash_atomic_1").orElseThrow().revoked(),
                "异常回滚后 user_session.revoked 必须恢复为 false");
        assertFalse(db.committedSchedulerLeases.containsKey("job_revoke_rb"));

        uow.transact(tx -> {
            assertTrue(sessionStore.revokeById("tok_hash_atomic_1"));
            assertFalse(sessionStore.revokeById("tok_hash_atomic_1"), "重复吊销幂等返回 false");
            return null;
        });
        Session revoked = sessionStore.findById("tok_hash_atomic_1").orElseThrow();
        assertTrue(revoked.revoked());
        assertEquals(1L, revoked.version());
    }

    @Test
    void readOnlyTransactionBlocksWritesAcrossAllFiveA1Stores() {
        var db = new TransactionalFakeJdbcDb();
        MyBatisRelationalUnitOfWork uow = newUnitOfWork(db.dataSource(), AES_KEY_1_HEX, "k1");

        uow.readOnly(tx -> {
            assertThrows(IllegalStateException.class, () -> uow.auditLogStore().append(
                    new AuditEntry("aud_ro", 0L, "u_1", "", "CMD", "T", "1", "rk", NOW)));
            assertThrows(IllegalStateException.class, () -> uow.inboxStore().appendIfAbsent(
                    new InboxEntry("inb_ro", 0L, "u_1", "", "OrderPaid", "ord_1", NOW)));
            assertThrows(IllegalStateException.class, () -> uow.evidenceStore().append(
                    new Evidence("ev_ro", 0L, "u_1", "image/png", "a".repeat(64), 10L, "blob/ro", "PAYMENT", NOW)));
            assertThrows(IllegalStateException.class, () -> uow.reviewRecordStore().append(
                    new ReviewRecord("rev_ro", 0L, "u_1", "m_1", "MERCHANT", "m_1", 1L, "APPROVED", "ok", "{}", NOW)));
            assertThrows(IllegalStateException.class, () -> uow.userSessionStore().insert(
                    new Session("tok_ro", 0L, "u_1", NOW.plusSeconds(60), false)));
            assertThrows(IllegalStateException.class, () -> uow.userSessionStore().revokeById("tok_ro"));
            assertThrows(IllegalStateException.class, () -> uow.userSessionStore().revokeAllByUserId("u_1"));
            assertThrows(IllegalStateException.class, () -> uow.userSessionStore().deleteExpiredBefore(NOW, 10));
            UserRoleStore roleStore = uow.userRoleStore();
            assertThrows(IllegalStateException.class,
                    () -> roleStore.grant("u_1", RoleScopeType.PLATFORM, "PLATFORM", "ADMIN"));
            return null;
        });
        assertTrue(db.committedAuditLogs.isEmpty());
        assertTrue(db.committedInboxEntries.isEmpty());
        assertTrue(db.committedEvidences.isEmpty());
        assertTrue(db.committedReviewRecords.isEmpty());
        assertTrue(db.committedUserSessions.isEmpty());
    }

    @Test
    void inboxStoreUsesSingleIdempotentInsertIgnoreWithoutRowLock() {
        var db = new TransactionalFakeJdbcDb();
        MyBatisRelationalUnitOfWork uow = newUnitOfWork(db.dataSource(), AES_KEY_1_HEX, "k1");
        InboxStore inboxStore = uow.inboxStore();
        InboxEntry entry = new InboxEntry("inb_dedup_1", 0L, "u_1", "m_1", "OrderPaid", "ord_100", NOW);

        boolean first = uow.transact(tx -> inboxStore.appendIfAbsent(entry));
        boolean second = uow.transact(tx -> inboxStore.appendIfAbsent(entry));

        assertTrue(first, "首次写入必须返回 true");
        assertFalse(second, "重复主键 INSERT IGNORE 必须幂等返回 false 且不抛异常");
        assertEquals(1, db.committedInboxEntries.size());
        assertEquals(entry, inboxStore.findById("inb_dedup_1").orElseThrow());

        List<String> allSql = db.allExecutedSql();
        assertTrue(allSql.stream()
                .anyMatch(sql -> sql.toUpperCase(Locale.ROOT).contains("INSERT IGNORE INTO INBOX_ENTRY")));
        assertTrue(allSql.stream().noneMatch(sql -> sql.toUpperCase(Locale.ROOT).contains("FOR UPDATE")),
                "Inbox 幂等投递禁止再执行 SELECT ... FOR UPDATE");
    }

    @Test
    void reviewRecordDaoStoresTransparentSnapshotJsonAndFieldCipherPreservesAadRotation() {
        var db = new TransactionalFakeJdbcDb();
        FieldCipher cipherK1 = FieldCipher.fromKeyringSpec("k1:" + AES_KEY_1_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipherK1);
        var uowK1 = new MyBatisRelationalUnitOfWork(
                db.dataSource(), new FieldCryptoSupport(cipherK1, hasher), cipherK1, true, FIXED_CLOCK, null);
        ReviewRecordStore dao = new ReviewRecordDao(uowK1.sqlSessionTemplate());

        String snapshot = "{\"legalName\":\"宁波慈溪清仓供应链有限公司\",\"taxId\":\"91330282MA2TEST001\"}";
        ReviewRecord rev1 = new ReviewRecord(
                "rev_plain_1", 0L, "u_rev", "m_1", "MERCHANT", "m_1", 1L, "APPROVED", "核验通过", snapshot, NOW);
        uowK1.transact(tx -> {
            dao.append(rev1);
            return null;
        });

        assertEquals(snapshot, db.committedReviewRecords.get("rev_plain_1").get("snapshot_json"));
        assertEquals(rev1, dao.findById("rev_plain_1").orElseThrow());

        // 收敛后的 5 列强敏感密文继续严格保持 AES-256-GCM AAD 绑定、密钥轮换与跨行防搬运
        FieldCryptoSupport cryptoK1 = new FieldCryptoSupport(cipherK1, hasher);
        String rawCipher1 = cryptoK1.encryptField("shipment", "shp_1", "pickup_code_enc", "88776655");
        assertTrue(rawCipher1.startsWith("v1:k1:"));
        assertFalse(rawCipher1.contains("88776655"));
        assertEquals("88776655", cryptoK1.decryptField("shipment", "shp_1", "pickup_code_enc", rawCipher1));

        FieldCipher cipherK1K2 = FieldCipher.fromKeyringSpec(
                "k1:" + AES_KEY_1_HEX + ",k2:" + AES_KEY_2_HEX, "k2");
        FieldCryptoSupport cryptoK2 = new FieldCryptoSupport(cipherK1K2, hasher);
        assertEquals("88776655", cryptoK2.decryptField("shipment", "shp_1", "pickup_code_enc", rawCipher1));
        String rawCipher2 = cryptoK2.encryptField("shipment", "shp_2", "pickup_code_enc", "88776655");
        assertTrue(rawCipher2.startsWith("v1:k2:"));
        assertNotEquals(rawCipher1, rawCipher2);

        FieldCryptoException tamper = assertThrows(
                FieldCryptoException.class,
                () -> cryptoK2.decryptField("shipment", "shp_2", "pickup_code_enc", rawCipher1));
        assertEquals(FieldCryptoErrorCode.DECRYPTION_FAILED, tamper.errorCode());
    }

    @Test
    void evidenceStoreTranslatesDuplicateStorageKeyToUniqueClaimConflict() {
        var db = new TransactionalFakeJdbcDb();
        MyBatisRelationalUnitOfWork uow = newUnitOfWork(db.dataSource(), AES_KEY_1_HEX, "k1");
        EvidenceStore evidenceStore = uow.evidenceStore();
        Evidence ev1 = new Evidence(
                "ev_1", 0L, "u_1", "image/png", "a".repeat(64), 2048L, "private/ev_dup.png", "PAYMENT", NOW);
        Evidence ev2 = new Evidence(
                "ev_2", 0L, "u_2", "image/png", "b".repeat(64), 1024L, "private/ev_dup.png", "QUALIFICATION", NOW);

        uow.transact(tx -> {
            evidenceStore.append(ev1);
            return null;
        });
        assertEquals(ev1, evidenceStore.findByStorageKey("private/ev_dup.png").orElseThrow());
        assertEquals(ev1, evidenceStore.getById("ev_1"));

        BusinessException conflict = assertThrows(BusinessException.class, () -> uow.transact(tx -> {
            evidenceStore.append(ev2);
            return null;
        }));
        assertEquals(CommonErrorCode.UNIQUE_CLAIM_CONFLICT.code(), conflict.code());
        assertEquals(1, db.committedEvidences.size());
    }

    private static MyBatisRelationalUnitOfWork newUnitOfWork(DataSource dataSource, String aesKeyHex, String kid) {
        FieldCipher cipher = FieldCipher.fromKeyringSpec(kid + ":" + aesKeyHex, kid);
        BlindIndexHasher hasher = BlindIndexHasher.create(HexFormat.of().parseHex(HMAC_KEY_HEX), cipher);
        return new MyBatisRelationalUnitOfWork(
                dataSource, new FieldCryptoSupport(cipher, hasher), cipher, true, FIXED_CLOCK, null);
    }

    /**
     * 可真实暂存并在 {@code commit()} 提交 / {@code rollback()} 丢弃写入的轻量内存伪 JDBC 数据源，
     * 专门用于验证 Spring {@code DataSourceTransactionManager} + {@code SqlSessionTemplate} 共享连接与原子回滚。
     */
    private static final class TransactionalFakeJdbcDb {
        final List<FakeConnection> openedConnections = new ArrayList<>();
        final Map<FakeConnection, List<String>> executedOnConnection = new LinkedHashMap<>();
        final Map<String, Map<String, Object>> committedSchedulerLeases = new LinkedHashMap<>();
        final Map<String, Map<String, Object>> committedAuditLogs = new LinkedHashMap<>();
        final Map<String, Map<String, Object>> committedInboxEntries = new LinkedHashMap<>();
        final Map<String, Map<String, Object>> committedEvidences = new LinkedHashMap<>();
        final Map<String, Map<String, Object>> committedReviewRecords = new LinkedHashMap<>();
        final Map<String, Map<String, Object>> committedUserSessions = new LinkedHashMap<>();

        DataSource dataSource() {
            return (DataSource) Proxy.newProxyInstance(
                    DataSource.class.getClassLoader(),
                    new Class<?>[]{DataSource.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "equals" -> proxy == args[0];
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "toString" -> "TransactionalFakeJdbcDb";
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        if ("getConnection".equals(method.getName())) {
                            FakeConnection conn = new FakeConnection(this);
                            openedConnections.add(conn);
                            executedOnConnection.put(conn, new ArrayList<>());
                            return conn.proxy();
                        }
                        throw new UnsupportedOperationException("DataSource." + method.getName());
                    });
        }

        List<String> allExecutedSql() {
            return executedOnConnection.values().stream().flatMap(List::stream).toList();
        }
    }

    private static final class FakeConnection {
        private final TransactionalFakeJdbcDb db;
        boolean autoCommit = true;
        boolean readOnly = false;
        int isolation = Connection.TRANSACTION_REPEATABLE_READ;
        int commits;
        int rollbacks;
        boolean closed;
        Map<String, Map<String, Object>> txSchedulerLeases;
        Map<String, Map<String, Object>> txAuditLogs;
        Map<String, Map<String, Object>> txInboxEntries;
        Map<String, Map<String, Object>> txEvidences;
        Map<String, Map<String, Object>> txReviewRecords;
        Map<String, Map<String, Object>> txUserSessions;

        FakeConnection(TransactionalFakeJdbcDb db) {
            this.db = db;
        }

        private void beginSnapshot() {
            txSchedulerLeases = deepCopy(db.committedSchedulerLeases);
            txAuditLogs = deepCopy(db.committedAuditLogs);
            txInboxEntries = deepCopy(db.committedInboxEntries);
            txEvidences = deepCopy(db.committedEvidences);
            txReviewRecords = deepCopy(db.committedReviewRecords);
            txUserSessions = deepCopy(db.committedUserSessions);
        }

        private void commitSnapshot() {
            if (txSchedulerLeases != null) {
                replaceAll(db.committedSchedulerLeases, txSchedulerLeases);
                replaceAll(db.committedAuditLogs, txAuditLogs);
                replaceAll(db.committedInboxEntries, txInboxEntries);
                replaceAll(db.committedEvidences, txEvidences);
                replaceAll(db.committedReviewRecords, txReviewRecords);
                replaceAll(db.committedUserSessions, txUserSessions);
                beginSnapshot();
            }
        }

        private void discardSnapshot() {
            txSchedulerLeases = null;
            txAuditLogs = null;
            txInboxEntries = null;
            txEvidences = null;
            txReviewRecords = null;
            txUserSessions = null;
        }

        private Map<String, Map<String, Object>> schedulerLeases() {
            return autoCommit ? db.committedSchedulerLeases : txSchedulerLeases;
        }

        private Map<String, Map<String, Object>> auditLogs() {
            return autoCommit ? db.committedAuditLogs : txAuditLogs;
        }

        private Map<String, Map<String, Object>> inboxEntries() {
            return autoCommit ? db.committedInboxEntries : txInboxEntries;
        }

        private Map<String, Map<String, Object>> evidences() {
            return autoCommit ? db.committedEvidences : txEvidences;
        }

        private Map<String, Map<String, Object>> reviewRecords() {
            return autoCommit ? db.committedReviewRecords : txReviewRecords;
        }

        private Map<String, Map<String, Object>> userSessions() {
            return autoCommit ? db.committedUserSessions : txUserSessions;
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
                                boolean next = (Boolean) args[0];
                                if (!next && autoCommit) {
                                    beginSnapshot();
                                } else if (next && !autoCommit) {
                                    discardSnapshot();
                                }
                                autoCommit = next;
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
                                commits++;
                                commitSnapshot();
                                yield null;
                            }
                            case "rollback" -> {
                                rollbacks++;
                                discardSnapshot();
                                yield null;
                            }
                            case "close" -> {
                                closed = true;
                                yield null;
                            }
                            case "isClosed" -> closed;
                            case "clearWarnings" -> null;
                            case "getMetaData" -> Proxy.newProxyInstance(
                                    DatabaseMetaData.class.getClassLoader(),
                                    new Class<?>[]{DatabaseMetaData.class},
                                    (mdProxy, mdMethod, mdArgs) -> switch (mdMethod.getName()) {
                                        case "getDatabaseProductName" -> "MySQL";
                                        case "getDatabaseProductVersion" -> "8.0.31";
                                        case "getDriverName" -> "MySQL Connector/J";
                                        default -> null;
                                    });
                            case "prepareStatement" -> createPreparedStatement((String) args[0]);
                            default -> throw new UnsupportedOperationException("Connection." + method.getName());
                        };
                    });
        }

        private PreparedStatement createPreparedStatement(String sql) {
            Map<Integer, Object> params = new HashMap<>();
            List<Map<String, Object>>[] lastRows = new List[]{List.of()};
            int[] lastUpdateCount = new int[]{-1};

            return (PreparedStatement) Proxy.newProxyInstance(
                    PreparedStatement.class.getClassLoader(),
                    new Class<?>[]{PreparedStatement.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "equals" -> proxy == args[0];
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "toString" -> "FakePreparedStatement[" + sql + "]";
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        String name = method.getName();
                        if (name.startsWith("set") && args != null && args.length >= 2
                                && args[0] instanceof Integer idx) {
                            if ("setNull".equals(name)) {
                                params.put(idx, null);
                            } else if ("setTimestamp".equals(name) && args[1] instanceof Timestamp ts) {
                                params.put(idx, ts.toLocalDateTime());
                            } else {
                                params.put(idx, args[1]);
                            }
                            return null;
                        }
                        return switch (name) {
                            case "execute" -> {
                                db.executedOnConnection.get(this).add(sql);
                                String upper = sql.strip().toUpperCase(Locale.ROOT);
                                if (upper.startsWith("SELECT")) {
                                    lastRows[0] = executeSelect(upper, params);
                                    lastUpdateCount[0] = -1;
                                    yield true;
                                }
                                lastUpdateCount[0] = executeUpdate(upper, params);
                                lastRows[0] = List.of();
                                yield false;
                            }
                            case "executeUpdate" -> {
                                db.executedOnConnection.get(this).add(sql);
                                int count = executeUpdate(sql.strip().toUpperCase(Locale.ROOT), params);
                                lastUpdateCount[0] = count;
                                yield count;
                            }
                            case "executeQuery" -> {
                                db.executedOnConnection.get(this).add(sql);
                                lastRows[0] = executeSelect(sql.strip().toUpperCase(Locale.ROOT), params);
                                yield createResultSet(lastRows[0]);
                            }
                            case "getResultSet" -> createResultSet(lastRows[0]);
                            case "getUpdateCount" -> lastUpdateCount[0];
                            case "getMoreResults" -> {
                                lastUpdateCount[0] = -1;
                                yield false;
                            }
                            case "close", "clearParameters", "clearWarnings", "setFetchSize", "setQueryTimeout" -> null;
                            case "isClosed" -> false;
                            default -> throw new UnsupportedOperationException("PreparedStatement." + name);
                        };
                    });
        }

        private int executeUpdate(String upperSql, Map<Integer, Object> p) throws SQLException {
            if (upperSql.startsWith("INSERT INTO SCHEDULER_LEASE")) {
                String id = (String) p.get(1);
                if (schedulerLeases().containsKey(id)) {
                    throw new SQLException("Duplicate entry for key 'scheduler_lease.PRIMARY'", "23000", 1062);
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", id);
                row.put("version", p.get(2));
                row.put("holder_id", p.get(3));
                row.put("leased_until", toLocalDateTime(p.get(4)));
                row.put("updated_at", toLocalDateTime(p.get(5)));
                schedulerLeases().put(id, row);
                return 1;
            }
            if (upperSql.startsWith("INSERT INTO AUDIT_LOG")) {
                String id = (String) p.get(1);
                if (auditLogs().containsKey(id)) {
                    throw new SQLException("Duplicate entry for key 'audit_log.PRIMARY'", "23000", 1062);
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", id);
                row.put("version", p.get(2));
                row.put("owner_id", p.get(3));
                row.put("merchant_id", p.get(4));
                row.put("command", p.get(5));
                row.put("target_type", p.get(6));
                row.put("target_id", p.get(7));
                row.put("request_key", p.get(8));
                row.put("occurred_at", toLocalDateTime(p.get(9)));
                auditLogs().put(id, row);
                return 1;
            }
            if (upperSql.startsWith("INSERT IGNORE INTO INBOX_ENTRY")) {
                String id = (String) p.get(1);
                if (inboxEntries().containsKey(id)) {
                    return 0;
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", id);
                row.put("version", p.get(2));
                row.put("owner_id", p.get(3));
                row.put("merchant_id", p.get(4));
                row.put("event_type", p.get(5));
                row.put("target_id", p.get(6));
                row.put("occurred_at", toLocalDateTime(p.get(7)));
                inboxEntries().put(id, row);
                return 1;
            }
            if (upperSql.startsWith("INSERT INTO EVIDENCE")) {
                String id = (String) p.get(1);
                String storageKey = (String) p.get(7);
                if (evidences().containsKey(id)) {
                    throw new SQLException("Duplicate entry for key 'evidence.PRIMARY'", "23000", 1062);
                }
                boolean dupKey = evidences().values().stream()
                        .anyMatch(r -> storageKey.equals(r.get("storage_key")));
                if (dupKey) {
                    throw new SQLException(
                            "Duplicate entry for key 'evidence.uk_evidence_storage_key'", "23000", 1062);
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", id);
                row.put("version", p.get(2));
                row.put("owner_id", p.get(3));
                row.put("media_type", p.get(4));
                row.put("sha256", p.get(5));
                row.put("size_bytes", p.get(6));
                row.put("storage_key", storageKey);
                row.put("purpose", p.get(8));
                row.put("created_at", toLocalDateTime(p.get(9)));
                evidences().put(id, row);
                return 1;
            }
            if (upperSql.startsWith("INSERT INTO REVIEW_RECORD")) {
                String id = (String) p.get(1);
                if (reviewRecords().containsKey(id)) {
                    throw new SQLException("Duplicate entry for key 'review_record.PRIMARY'", "23000", 1062);
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", id);
                row.put("version", p.get(2));
                row.put("owner_id", p.get(3));
                row.put("merchant_id", p.get(4));
                row.put("target_type", p.get(5));
                row.put("target_id", p.get(6));
                row.put("target_version", p.get(7));
                row.put("decision", p.get(8));
                row.put("reason", p.get(9));
                row.put("snapshot_json", p.get(10));
                row.put("reviewed_at", toLocalDateTime(p.get(11)));
                reviewRecords().put(id, row);
                return 1;
            }
            if (upperSql.startsWith("INSERT INTO USER_SESSION")) {
                String id = (String) p.get(1);
                if (userSessions().containsKey(id)) {
                    throw new SQLException("Duplicate entry for key 'user_session.PRIMARY'", "23000", 1062);
                }
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("id", id);
                row.put("version", p.get(2));
                row.put("user_id", p.get(3));
                row.put("expires_at", toLocalDateTime(p.get(4)));
                row.put("revoked", p.get(5));
                userSessions().put(id, row);
                return 1;
            }
            if (upperSql.startsWith("UPDATE USER_SESSION") && upperSql.contains("WHERE ID = ?")) {
                String id = (String) p.get(2);
                Map<String, Object> row = userSessions().get(id);
                if (row == null || Boolean.TRUE.equals(row.get("revoked"))) {
                    return 0;
                }
                row.put("revoked", true);
                row.put("version", ((Number) row.get("version")).longValue() + 1L);
                return 1;
            }
            throw new UnsupportedOperationException("Unsupported write SQL: " + upperSql);
        }

        private List<Map<String, Object>> executeSelect(String upperSql, Map<Integer, Object> p) {
            if (upperSql.contains("FROM AUDIT_LOG") && upperSql.contains("WHERE ID = ?")) {
                Map<String, Object> row = auditLogs().get(p.get(1));
                return row == null ? List.of() : List.of(row);
            }
            if (upperSql.contains("FROM INBOX_ENTRY") && upperSql.contains("WHERE ID = ?")) {
                Map<String, Object> row = inboxEntries().get(p.get(1));
                return row == null ? List.of() : List.of(row);
            }
            if (upperSql.contains("FROM EVIDENCE") && upperSql.contains("WHERE ID = ?")) {
                Map<String, Object> row = evidences().get(p.get(1));
                return row == null ? List.of() : List.of(row);
            }
            if (upperSql.contains("FROM EVIDENCE") && upperSql.contains("WHERE STORAGE_KEY = ?")) {
                String key = (String) p.get(1);
                return evidences().values().stream()
                        .filter(r -> key.equals(r.get("storage_key")))
                        .limit(1)
                        .toList();
            }
            if (upperSql.contains("FROM REVIEW_RECORD") && upperSql.contains("WHERE ID = ?")) {
                Map<String, Object> row = reviewRecords().get(p.get(1));
                return row == null ? List.of() : List.of(row);
            }
            if (upperSql.contains("FROM USER_SESSION") && upperSql.contains("WHERE ID = ?")) {
                Map<String, Object> row = userSessions().get(p.get(1));
                return row == null ? List.of() : List.of(row);
            }
            throw new UnsupportedOperationException("Unsupported select SQL: " + upperSql);
        }

        private static ResultSet createResultSet(List<Map<String, Object>> rows) {
            List<String> columns = rows.isEmpty() ? List.of() : new ArrayList<>(rows.get(0).keySet());
            int[] cursor = new int[]{-1};
            boolean[] lastWasNull = new boolean[]{false};

            ResultSetMetaData metaData = (ResultSetMetaData) Proxy.newProxyInstance(
                    ResultSetMetaData.class.getClassLoader(),
                    new Class<?>[]{ResultSetMetaData.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "getColumnCount" -> columns.size();
                        case "getColumnLabel", "getColumnName" -> columns.get(((Integer) args[0]) - 1);
                        case "getColumnType" -> Types.VARCHAR;
                        case "getColumnClassName" -> Object.class.getName();
                        default -> throw new UnsupportedOperationException("ResultSetMetaData." + method.getName());
                    });

            return (ResultSet) Proxy.newProxyInstance(
                    ResultSet.class.getClassLoader(),
                    new Class<?>[]{ResultSet.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "equals" -> proxy == args[0];
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "toString" -> "FakeResultSet";
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        return switch (method.getName()) {
                            case "next" -> {
                                cursor[0]++;
                                yield cursor[0] < rows.size();
                            }
                            case "getMetaData" -> metaData;
                            case "getType" -> ResultSet.TYPE_FORWARD_ONLY;
                            case "getConcurrency" -> ResultSet.CONCUR_READ_ONLY;
                            case "wasNull" -> lastWasNull[0];
                            case "close" -> null;
                            case "isClosed" -> false;
                            case "getString" -> {
                                Object val = readCol(rows, columns, cursor[0], args[0], lastWasNull);
                                yield val == null ? null : val.toString();
                            }
                            case "getLong" -> {
                                Object val = readCol(rows, columns, cursor[0], args[0], lastWasNull);
                                yield val == null ? 0L : ((Number) val).longValue();
                            }
                            case "getInt" -> {
                                Object val = readCol(rows, columns, cursor[0], args[0], lastWasNull);
                                yield val == null ? 0 : ((Number) val).intValue();
                            }
                            case "getBoolean" -> {
                                Object val = readCol(rows, columns, cursor[0], args[0], lastWasNull);
                                yield val != null && (val instanceof Boolean b ? b : ((Number) val).intValue() != 0);
                            }
                            case "getTimestamp" -> {
                                Object val = readCol(rows, columns, cursor[0], args[0], lastWasNull);
                                if (val == null) {
                                    yield null;
                                }
                                yield val instanceof LocalDateTime ldt ? Timestamp.valueOf(ldt) : (Timestamp) val;
                            }
                            case "getObject" -> {
                                Object val = readCol(rows, columns, cursor[0], args[0], lastWasNull);
                                if (val == null) {
                                    yield null;
                                }
                                if (args.length == 2 && args[1] == LocalDateTime.class) {
                                    yield toLocalDateTime(val);
                                }
                                yield val;
                            }
                            default -> throw new UnsupportedOperationException("ResultSet." + method.getName());
                        };
                    });
        }

        private static Object readCol(
                List<Map<String, Object>> rows,
                List<String> columns,
                int rowIdx,
                Object colRef,
                boolean[] lastWasNull) {
            Map<String, Object> row = rows.get(rowIdx);
            String colName = colRef instanceof Integer idx
                    ? columns.get(idx - 1)
                    : ((String) colRef).toLowerCase(Locale.ROOT);
            Object val = row.get(colName);
            lastWasNull[0] = (val == null);
            return val;
        }

        private static LocalDateTime toLocalDateTime(Object val) {
            if (val == null) {
                return null;
            }
            if (val instanceof LocalDateTime ldt) {
                return ldt;
            }
            if (val instanceof Timestamp ts) {
                return ts.toLocalDateTime();
            }
            throw new IllegalArgumentException("Unexpected datetime value: " + val.getClass());
        }

        private static Map<String, Map<String, Object>> deepCopy(Map<String, Map<String, Object>> source) {
            Map<String, Map<String, Object>> copy = new LinkedHashMap<>();
            source.forEach((k, v) -> copy.put(k, new LinkedHashMap<>(v)));
            return copy;
        }

        private static void replaceAll(
                Map<String, Map<String, Object>> target, Map<String, Map<String, Object>> source) {
            target.clear();
            source.forEach((k, v) -> target.put(k, new LinkedHashMap<>(v)));
        }
    }
}
