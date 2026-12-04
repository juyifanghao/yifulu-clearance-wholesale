package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Behavior-locking tests for {@link JdbcQueries#queryNewestPage} and {@link RestoreIntegrityVerifier}. */
class JdbcQueriesNewestPageTest {
    private record RecordedSql(String sql, List<Object> params) {}

    private final RecordJsonCodec codec = new RecordJsonCodec();
    private final AggregateEnvelopeCipher cipher = AggregateEnvelopeCipher.defaultDevCipher(codec);
    private final JdbcSnapshotMapper snapshots = new JdbcSnapshotMapper(codec, cipher);

    @Test
    void firstPageCompositeAndPlainCursorsPreserveSqlFiltersOrderAndBoundaries() {
        var s1 = session("s-1");
        var s2 = session("s-2");
        var recorder = new ScriptedJdbc();
        recorder.enqueue(List.of(new Object[]{"s-1", codec.encode(s1), 2000L, 2},
                new Object[]{"s-2", codec.encode(s2), 1000L, 2}));
        var queries = new JdbcQueries(recorder.connection(), snapshots);

        var full = queries.queryNewestPage(Session.class, new Repository.Query("u-1", null, "ACTIVE", null, 2));
        assertEquals(1, recorder.executed.size());
        assertEquals(
                "SELECT aggregate_id, payload, updated_at_ms, payload_schema_version FROM aggregate_snapshot"
                        + " WHERE aggregate_type=? AND owner_id=? AND aggregate_state=?"
                        + " ORDER BY updated_at_ms DESC, aggregate_id ASC LIMIT ?",
                recorder.executed.get(0).sql());
        assertEquals(List.of("Session", "u-1", "ACTIVE", 2), recorder.executed.get(0).params());
        assertEquals("1000:s-2", full.nextCursor());

        recorder.enqueue(List.<Object[]>of(new Object[]{"s-2", codec.encode(s2), 1000L, 2}));
        assertNull(
                queries.queryNewestPage(Session.class, new Repository.Query(null, null, null, null, 2)).nextCursor());
        recorder.enqueue(List.of());
        assertNull(
                queries.queryNewestPage(Session.class, new Repository.Query(null, null, null, null, 1)).nextCursor());

        recorder.executed.clear();
        recorder.enqueue(List.<Object[]>of(new Object[]{"s-3", codec.encode(session("s-3")), 1700000000000L, 2}));
        queries.queryNewestPage(Session.class, new Repository.Query(null, "m-1", null, "1700000000000:s-2", 2));
        assertEquals(1, recorder.executed.size());
        assertEquals(
                "SELECT aggregate_id, payload, updated_at_ms, payload_schema_version FROM aggregate_snapshot"
                        + " WHERE aggregate_type=? AND merchant_id=?"
                        + " AND updated_at_ms<=? AND (updated_at_ms<? OR aggregate_id>?)"
                        + " ORDER BY updated_at_ms DESC, aggregate_id ASC LIMIT ?",
                recorder.executed.get(0).sql());
        assertEquals(List.of("Session", "m-1", 1700000000000L, 1700000000000L, "s-2", 2),
                recorder.executed.get(0).params());

        recorder.executed.clear();
        recorder.enqueue(List.<Object[]>of(new Object[]{0L}));
        recorder.enqueue(List.<Object[]>of(new Object[]{"s-next", codec.encode(session("s-next")), 0L, 2}));
        queries.queryNewestPage(Session.class, new Repository.Query("u-1", "m-1", "ACTIVE", "s-zero", 5));
        assertEquals(2, recorder.executed.size());
        assertEquals(List.of("Session", "s-zero", "u-1", "m-1", "ACTIVE"), recorder.executed.get(0).params());
        assertEquals(List.of("Session", "u-1", "m-1", "ACTIVE", 0L, 0L, "s-zero", 5),
                recorder.executed.get(1).params());

        recorder.executed.clear();
        recorder.enqueue(List.of());
        var missing = queries.queryNewestPage(Session.class,
                new Repository.Query("u-1", "m-1", "ACTIVE", "s-other", 5));
        assertEquals(1, recorder.executed.size());
        assertTrue(missing.items().isEmpty());
        assertNull(missing.nextCursor());

        recorder.enqueue(List.<Object[]>of(new Object[]{"s-1", codec.encode(s1), 10L, 99}));
        assertThrows(IllegalStateException.class,
                () -> queries.queryNewestPage(Session.class, new Repository.Query(null, null, null, null, 5)));
    }

    @Test
    void restoreIntegrityVerifierGuardsEvidenceBlobsAndDirectoryInventory(@TempDir Path tempDir) throws Exception {
        Path missingDir = tempDir.resolve("never-created");
        assertThrows(NullPointerException.class,
                () -> RestoreIntegrityVerifier.verify(null, "u", "", missingDir, Map.of()));
        assertThrows(IllegalArgumentException.class,
                () -> RestoreIntegrityVerifier.verify("jdbc:mysql://127.0.0.1:1/market_prod", "u", "", missingDir,
                        Map.of()));
        assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.auditEvidenceDirectory(missingDir, Set.of()));
        assertFalse(Files.exists(missingDir));

        Path evidenceDir = Files.createDirectory(tempDir.resolve("evidence"));
        String refKey = "file_00000000000000000000000000000001.bin";
        String orphanB = "file_0000000000000000000000000000000b.bin";
        String orphanA = "file_0000000000000000000000000000000a.bin";
        String partKey = "file_00000000000000000000000000000002.part";
        byte[] content = new byte[]{1, 2, 3, 4};
        Files.write(evidenceDir.resolve(refKey), content);
        Files.write(evidenceDir.resolve(orphanB), content);
        Files.write(evidenceDir.resolve(orphanA), content);
        Files.write(evidenceDir.resolve(partKey), new byte[]{9});
        Files.writeString(evidenceDir.resolve("ignore.txt"), "ignored");

        var blobStore = LocalBlobStore.forReadOnlyVerification(evidenceDir);
        var validEv = new Evidence("ev-1", 0, "u-1", "image/png", Crypto.sha256Bytes(content), content.length, refKey,
                "PRODUCT", Instant.EPOCH);
        var refs = new HashSet<String>();
        assertTrue(RestoreIntegrityVerifier.verifySnapshotRow(
                snapshotRow("Evidence", "ev-1", "u-1", "", "", 0L, 2, codec.encode(validEv), true),
                codec, cipher, snapshots, blobStore, refs));
        assertEquals(Set.of(refKey), refs);

        var wrongSize = new Evidence("ev-2", 0, "u-1", "image/png", Crypto.sha256Bytes(content), 99, refKey, "PRODUCT",
                Instant.EPOCH);
        assertTrue(assertThrows(IllegalStateException.class, () -> RestoreIntegrityVerifier.verifySnapshotRow(
                snapshotRow("Evidence", "ev-2", "u-1", "", "", 0L, 2, codec.encode(wrongSize), true),
                codec, cipher, snapshots, blobStore, new HashSet<>())).getMessage().contains("size mismatch"));

        var wrongHash = new Evidence("ev-3", 0, "u-1", "image/png", "0".repeat(64), content.length, refKey, "PRODUCT",
                Instant.EPOCH);
        assertTrue(assertThrows(IllegalStateException.class, () -> RestoreIntegrityVerifier.verifySnapshotRow(
                snapshotRow("Evidence", "ev-3", "u-1", "", "", 0L, 2, codec.encode(wrongHash), true),
                codec, cipher, snapshots, blobStore, new HashSet<>())).getMessage().contains("SHA-256 mismatch"));

        var inv = RestoreIntegrityVerifier.auditEvidenceDirectory(evidenceDir, refs);
        assertEquals(List.of(orphanA, orphanB), inv.unreferenced());
        assertEquals(List.of(partKey), inv.interrupted());

        Files.createDirectory(evidenceDir.resolve("file_0000000000000000000000000000000f.bin"));
        assertTrue(assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.auditEvidenceDirectory(evidenceDir, refs))
                .getMessage().contains("Expected regular evidence file"));
    }

    private static Session session(String id) {
        return new Session(id, 0, "u-1", Instant.parse("2026-06-01T00:00:00Z"), false);
    }

    private static ResultSet snapshotRow(Object... cols) {
        return ScriptedJdbc.resultSet(List.<Object[]>of(cols), 0);
    }

    private static final class ScriptedJdbc {
        final List<RecordedSql> executed = new ArrayList<>();
        private final Deque<List<Object[]>> responses = new ArrayDeque<>();

        void enqueue(List<Object[]> rows) {
            responses.addLast(rows);
        }

        Connection connection() {
            return proxy(Connection.class,
                    (p, m, a) -> "prepareStatement".equals(m.getName()) ? ps((String) a[0]) : null);
        }

        private PreparedStatement ps(String sql) {
            var bound = new TreeMap<Integer, Object>();
            return proxy(PreparedStatement.class, (p, m, a) -> switch (m.getName()) {
                case "setObject", "setString", "setInt", "setLong" -> {
                    bound.put((Integer) a[0], a[1]);
                    yield null;
                }
                case "executeQuery" -> {
                    executed.add(new RecordedSql(sql, new ArrayList<>(bound.values())));
                    yield resultSet(responses.isEmpty() ? List.of() : responses.removeFirst(), -1);
                }
                case "close" -> null;
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }

        static ResultSet resultSet(List<Object[]> rows, int startIdx) {
            int[] idx = {startIdx};
            return proxy(ResultSet.class, (p, m, a) -> switch (m.getName()) {
                case "next" -> ++idx[0] < rows.size();
                case "getString" -> (String) rows.get(idx[0])[(Integer) a[0] - 1];
                case "getLong" -> ((Number) rows.get(idx[0])[(Integer) a[0] - 1]).longValue();
                case "getInt" -> ((Number) rows.get(idx[0])[(Integer) a[0] - 1]).intValue();
                case "getBoolean" -> (Boolean) rows.get(idx[0])[(Integer) a[0] - 1];
                case "close" -> null;
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }

        @SuppressWarnings("unchecked")
        private static <T> T proxy(Class<T> iface, java.lang.reflect.InvocationHandler handler) {
            return (T) Proxy.newProxyInstance(iface.getClassLoader(), new Class<?>[]{iface}, handler);
        }
    }
}
