package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Behavior-locking characterization tests for {@link JdbcKeyRotation#reencryptSensitiveAggregates}. */
class JdbcKeyRotationBehaviorTest {
    private static final String KEY_1 = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String KEY_2 = "f0e1d2c3b4a5968778695a4b3c2d1e0f0f1e2d3c4b5a69788796a5b4c3d2e1f0";
    private static final String EXPECTED_UPDATE_SQL = "UPDATE aggregate_snapshot SET payload=? "
            + "WHERE aggregate_type=? AND aggregate_id=? AND version=? AND payload_schema_version=?";

    private final RecordJsonCodec codec = new RecordJsonCodec();
    private final AggregateEnvelopeCipher k1Cipher = AggregateEnvelopeCipher.fromKeyringSpec(
            "k1:" + KEY_1, "k1", codec);
    private final AggregateEnvelopeCipher k2Cipher = AggregateEnvelopeCipher.fromKeyringSpec(
            "k1:" + KEY_1 + ",k2:" + KEY_2, "k2", codec);

    private String pickupPlain(String id) {
        return codec.encode(new PickupPoint(
                id, 0L, "mer_1", "自提点" + id, "测试路1号", "13800001111", "09:00-18:00", true,
                Instant.parse("2026-01-01T00:00:00Z")));
    }

    private String pickupEnc(AggregateEnvelopeCipher cipher, String id) {
        return cipher.encrypt("PickupPoint", id, pickupPlain(id));
    }

    private JdbcKeyRotation rotation(StubDb db) {
        return new JdbcKeyRotation(db::open, new JdbcSnapshotMapper(codec, k2Cipher), k2Cipher);
    }

    @Test
    void validatesBatchLimitConnectionModeSqlContractAndPaginationCap() {
        var db = new StubDb();
        var rot = rotation(db);
        assertEquals("batchLimit must be > 0",
                assertThrows(IllegalArgumentException.class, () -> rot.reencryptSensitiveAggregates(0)).getMessage());
        assertEquals("batchLimit must be > 0",
                assertThrows(IllegalArgumentException.class, () -> rot.reencryptSensitiveAggregates(-5)).getMessage());

        String p1Plain = pickupPlain("pp_1");
        String p2K1 = pickupEnc(k1Cipher, "pp_2");
        String p3K2 = pickupEnc(k2Cipher, "pp_3");
        String p4K1 = pickupEnc(k1Cipher, "pp_4");
        db.selectPages.add(List.<Object[]>of(
                new Object[]{"PickupPoint", "pp_1", 1L, p1Plain, 2},
                new Object[]{"PickupPoint", "pp_3", 2L, p3K2, 2},
                new Object[]{"PickupPoint", "pp_2", 3L, p2K1, 2},
                new Object[]{"PickupPoint", "pp_4", 4L, p4K1, 2}));
        db.updateResults.add(1);
        db.updateResults.add(1);

        int updated = rot.reencryptSensitiveAggregates(2);
        assertEquals(2, updated);
        assertEquals(1, db.openedConnections.get());
        assertEquals(List.of("autoCommit=true", "readOnly=false", "close"), db.connEvents);
        assertEquals(1, db.selectSqls.size());
        assertEquals(64, db.selectParams.get(0).get(AggregateEnvelopeCipher.SENSITIVE_TYPES.size() + 5));
        assertEquals(1, db.preparedUpdateCount.get(), "UPDATE PreparedStatement must be reused per page");
        assertEquals(1, db.preparedRereadCount.get(), "Reread PreparedStatement must be reused per page");
        assertEquals(2, db.updateCalls.size());
        assertEquals(EXPECTED_UPDATE_SQL, db.updateSqls.get(0));
        // pp_1 updated (version=1, schema=2), pp_3 skipped (already k2), pp_2 updated (version=3, schema=2), pp_4 capped
        assertEquals("PickupPoint", db.updateCalls.get(0).get(2));
        assertEquals("pp_1", db.updateCalls.get(0).get(3));
        assertEquals(1L, db.updateCalls.get(0).get(4));
        assertEquals(2, db.updateCalls.get(0).get(5));
        String reenc1 = (String) db.updateCalls.get(0).get(1);
        assertFalse(k2Cipher.needsReencryption(reenc1));
        assertEquals(p1Plain, k2Cipher.decrypt("PickupPoint", "pp_1", reenc1));
        assertEquals("pp_2", db.updateCalls.get(1).get(3));
        assertEquals(3L, db.updateCalls.get(1).get(4));
        assertEquals(0, db.rereadCalls.size());
    }

    @Test
    void casRetryHandlesConcurrentVersionBumpDeleteAlreadyRotatedAndExhaustion() {
        // 1) CAS miss -> reread shows version bumped still k1 -> 2nd attempt succeeds;
        // 2) CAS miss -> reread empty (concurrently deleted) -> settles without error;
        // 3) CAS miss -> reread shows already k2 -> settles without 2nd UPDATE.
        var db = new StubDb();
        db.selectPages.add(List.<Object[]>of(
                new Object[]{"PickupPoint", "pp_retry", 1L, pickupEnc(k1Cipher, "pp_retry"), 2},
                new Object[]{"PickupPoint", "pp_del", 1L, pickupEnc(k1Cipher, "pp_del"), 2},
                new Object[]{"PickupPoint", "pp_done", 1L, pickupEnc(k1Cipher, "pp_done"), 2}));
        db.updateResults.addAll(List.of(0, 1, 0, 0));
        db.rereadRows.add(List.<Object[]>of(new Object[]{2L, pickupEnc(k1Cipher, "pp_retry"), 2}));
        db.rereadRows.add(List.of());
        db.rereadRows.add(List.<Object[]>of(new Object[]{5L, pickupEnc(k2Cipher, "pp_done"), 2}));

        assertEquals(1, rotation(db).reencryptSensitiveAggregates(10));
        assertEquals(4, db.updateCalls.size());
        assertEquals(1L, db.updateCalls.get(0).get(4));
        assertEquals(2L, db.updateCalls.get(1).get(4));
        assertEquals("pp_del", db.updateCalls.get(2).get(3));
        assertEquals("pp_done", db.updateCalls.get(3).get(3));
        assertEquals(3, db.rereadCalls.size());

        // 4) 3 consecutive CAS misses throw PII_REENCRYPT_CONFLICT after exactly 3 updates & 3 rereads.
        var conflictDb = new StubDb();
        String stale = pickupEnc(k1Cipher, "pp_hot");
        conflictDb.selectPages.add(List.<Object[]>of(new Object[]{"PickupPoint", "pp_hot", 1L, stale, 2}));
        conflictDb.updateResults.addAll(List.of(0, 0, 0));
        conflictDb.rereadRows.add(List.<Object[]>of(new Object[]{2L, stale, 2}));
        conflictDb.rereadRows.add(List.<Object[]>of(new Object[]{3L, stale, 2}));
        conflictDb.rereadRows.add(List.<Object[]>of(new Object[]{4L, stale, 2}));
        IllegalStateException ex = assertThrows(IllegalStateException.class,
                () -> rotation(conflictDb).reencryptSensitiveAggregates(1));
        assertEquals(AggregateEnvelopeCipher.REENCRYPT_CONFLICT_CODE, ex.getMessage());
        assertEquals(3, conflictDb.updateCalls.size());
        assertEquals(3, conflictDb.rereadCalls.size());
    }

    @Test
    void abortsOnUnsupportedSchemaVersionInSelectOrRereadAndClampsMaxPageSize() {
        var badSelectDb = new StubDb();
        badSelectDb.selectPages.add(List.<Object[]>of(
                new Object[]{"PickupPoint", "pp_bad", 1L, pickupPlain("pp_bad"), 99}));
        assertTrue(assertThrows(IllegalStateException.class,
                () -> rotation(badSelectDb).reencryptSensitiveAggregates(600))
                .getMessage().contains("Unsupported aggregate payload schema version: 99"));
        assertEquals(500, badSelectDb.selectParams.get(0).get(AggregateEnvelopeCipher.SENSITIVE_TYPES.size() + 5));
        assertEquals(0, badSelectDb.updateCalls.size());

        var badRereadDb = new StubDb();
        badRereadDb.selectPages.add(List.<Object[]>of(
                new Object[]{"PickupPoint", "pp_bad2", 1L, pickupEnc(k1Cipher, "pp_bad2"), 2}));
        badRereadDb.updateResults.add(0);
        badRereadDb.rereadRows.add(List.<Object[]>of(new Object[]{2L, pickupEnc(k1Cipher, "pp_bad2"), 99}));
        assertTrue(assertThrows(IllegalStateException.class,
                () -> rotation(badRereadDb).reencryptSensitiveAggregates(1))
                .getMessage().contains("Unsupported aggregate payload schema version: 99"));
        assertEquals(1, badRereadDb.updateCalls.size());
    }

    @Test
    void advancesCompositeCursorAcrossFullPagesUntilShortPageEndsScan() {
        var db = new StubDb();
        var fullPage = new ArrayList<Object[]>(64);
        String alreadyK2 = pickupEnc(k2Cipher, "pp_00");
        for (int i = 0; i < 64; i++) {
            fullPage.add(new Object[]{"PickupPoint", String.format("pp_%02d", i), 1L, alreadyK2, 2});
        }
        db.selectPages.add(fullPage);
        db.selectPages.add(List.<Object[]>of(
                new Object[]{"PickupPoint", "pp_64", 1L, pickupEnc(k1Cipher, "pp_64"), 2}));
        db.updateResults.add(1);

        assertEquals(1, rotation(db).reencryptSensitiveAggregates(10));
        assertEquals(2, db.openedConnections.get());
        assertEquals(2, db.selectParams.size());
        int cursorOffset = AggregateEnvelopeCipher.SENSITIVE_TYPES.size();
        assertEquals("", db.selectParams.get(0).get(cursorOffset + 1));
        assertEquals("", db.selectParams.get(0).get(cursorOffset + 3));
        assertEquals("PickupPoint", db.selectParams.get(1).get(cursorOffset + 1));
        assertEquals("PickupPoint", db.selectParams.get(1).get(cursorOffset + 2));
        assertEquals("pp_63", db.selectParams.get(1).get(cursorOffset + 3));
        assertEquals(1, db.updateCalls.size());
        assertEquals("pp_64", db.updateCalls.get(0).get(3));
    }

    private static final class StubDb {
        final AtomicInteger openedConnections = new AtomicInteger();
        final AtomicInteger preparedUpdateCount = new AtomicInteger();
        final AtomicInteger preparedRereadCount = new AtomicInteger();
        final List<String> connEvents = new ArrayList<>();
        final List<String> selectSqls = new ArrayList<>();
        final List<Map<Integer, Object>> selectParams = new ArrayList<>();
        final List<String> updateSqls = new ArrayList<>();
        final List<Map<Integer, Object>> updateCalls = new ArrayList<>();
        final List<Map<Integer, Object>> rereadCalls = new ArrayList<>();
        final Deque<List<Object[]>> selectPages = new ArrayDeque<>();
        final Deque<Integer> updateResults = new ArrayDeque<>();
        final Deque<List<Object[]>> rereadRows = new ArrayDeque<>();

        Connection open() throws SQLException {
            openedConnections.incrementAndGet();
            return (Connection) Proxy.newProxyInstance(
                    Connection.class.getClassLoader(), new Class<?>[]{Connection.class}, (p, m, args) -> {
                        return switch (m.getName()) {
                            case "setAutoCommit" -> {
                                connEvents.add("autoCommit=" + args[0]);
                                yield null;
                            }
                            case "setReadOnly" -> {
                                connEvents.add("readOnly=" + args[0]);
                                yield null;
                            }
                            case "close" -> {
                                connEvents.add("close");
                                yield null;
                            }
                            case "prepareStatement" -> prepare((String) args[0]);
                            default -> throw new UnsupportedOperationException(m.getName());
                        };
                    });
        }

        private PreparedStatement prepare(String sql) {
            if (sql.startsWith("UPDATE ")) {
                preparedUpdateCount.incrementAndGet();
                updateSqls.add(sql);
            } else if (sql.startsWith("SELECT version, payload")) {
                preparedRereadCount.incrementAndGet();
            } else {
                selectSqls.add(sql);
            }
            var bound = new TreeMap<Integer, Object>();
            return (PreparedStatement) Proxy.newProxyInstance(
                    PreparedStatement.class.getClassLoader(), new Class<?>[]{PreparedStatement.class}, (p, m, a) -> {
                        return switch (m.getName()) {
                            case "setString", "setInt", "setLong" -> {
                                bound.put((Integer) a[0], a[1]);
                                yield null;
                            }
                            case "executeUpdate" -> {
                                updateCalls.add(new TreeMap<>(bound));
                                yield updateResults.removeFirst();
                            }
                            case "executeQuery" -> {
                                if (sql.startsWith("SELECT version, payload")) {
                                    rereadCalls.add(new TreeMap<>(bound));
                                    yield resultSet(rereadRows.removeFirst());
                                }
                                selectParams.add(new TreeMap<>(bound));
                                yield resultSet(selectPages.isEmpty() ? List.of() : selectPages.removeFirst());
                            }
                            case "close" -> null;
                            default -> throw new UnsupportedOperationException(m.getName());
                        };
                    });
        }

        private ResultSet resultSet(List<Object[]> rows) {
            int[] idx = {-1};
            return (ResultSet) Proxy.newProxyInstance(
                    ResultSet.class.getClassLoader(), new Class<?>[]{ResultSet.class}, (p, m, args) -> {
                        return switch (m.getName()) {
                            case "next" -> ++idx[0] < rows.size();
                            case "getString" -> (String) rows.get(idx[0])[(Integer) args[0] - 1];
                            case "getLong" -> ((Number) rows.get(idx[0])[(Integer) args[0] - 1]).longValue();
                            case "getInt" -> ((Number) rows.get(idx[0])[(Integer) args[0] - 1]).intValue();
                            case "close" -> null;
                            default -> throw new UnsupportedOperationException(m.getName());
                        };
                    });
        }
    }
}
