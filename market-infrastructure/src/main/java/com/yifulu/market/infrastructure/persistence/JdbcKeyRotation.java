package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.UnitOfWork.PiiEncryptionStatus;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import static com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork.sqlError;

final class JdbcKeyRotation {
    private static final String REREAD_SQL = "SELECT version, payload, payload_schema_version FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?";
    private static final String UPDATE_SQL = "UPDATE aggregate_snapshot SET payload=? "
            + "WHERE aggregate_type=? AND aggregate_id=? AND version=? AND payload_schema_version=?";

    private record Candidate(String type, String id, long version, String payload, int schemaVersion) {}

    private final JdbcUnitOfWork.ConnectionFactory factory;
    private final JdbcSnapshotMapper snapshots;
    private final AggregateEnvelopeCipher cipher;

    JdbcKeyRotation(JdbcUnitOfWork.ConnectionFactory factory, JdbcSnapshotMapper snapshots,
            AggregateEnvelopeCipher cipher) {
        this.factory = factory;
        this.snapshots = snapshots;
        this.cipher = cipher;
    }
    private static final int MAX_REENCRYPT_CAS_ATTEMPTS = 3;
    static final String VALID_ENVELOPE_SQL_EXPR = "("
            + "JSON_TYPE(payload) = 'OBJECT' "
            + "AND JSON_LENGTH(payload) = 5 "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$._enc')) = 'STRING' "
            + "AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$._enc')) = 'AES-256-GCM' "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$.v')) = 'INTEGER' "
            + "AND JSON_EXTRACT(payload, '$.v') = 1 "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$.kid')) = 'STRING' "
            + "AND CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.kid'))) > 0 "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$.iv')) = 'STRING' "
            + "AND CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.iv'))) > 0 "
            + "AND JSON_TYPE(JSON_EXTRACT(payload, '$.ct')) = 'STRING' "
            + "AND CHAR_LENGTH(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.ct'))) > 0"
            + ")";
    private static final String ACTIVE_KID_MATCH_SQL_EXPR = "CAST(JSON_UNQUOTE(JSON_EXTRACT(payload, '$.kid')) "
            + "AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_bin = "
            + "CAST(? AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_bin";
    String activeEncryptionKeyId() {
        return cipher.activeKeyId();
    }
    PiiEncryptionStatus piiEncryptionStatus() {
        List<String> sensitiveTypes = AggregateEnvelopeCipher.SENSITIVE_TYPES.stream().sorted().toList();
        String placeholders = String.join(",", Collections.nCopies(sensitiveTypes.size(), "?"));
        String sql = "SELECT "
                + "COALESCE(SUM(CASE WHEN NOT COALESCE(" + VALID_ENVELOPE_SQL_EXPR + ", FALSE) THEN 1 ELSE 0 END), 0), "
                + "COALESCE(SUM(CASE WHEN COALESCE(" + VALID_ENVELOPE_SQL_EXPR + ", FALSE) "
                + "AND NOT COALESCE(" + ACTIVE_KID_MATCH_SQL_EXPR + ", FALSE) THEN 1 ELSE 0 END), 0) "
                + "FROM aggregate_snapshot WHERE aggregate_type IN (" + placeholders + ")";
        try (var conn = factory.open()) {
            conn.setReadOnly(true);
            try (var ps = conn.prepareStatement(sql)) {
                int idx = 1;
                ps.setString(idx++, cipher.activeKeyId());
                for (String t : sensitiveTypes) {
                    ps.setString(idx++, t);
                }
                try (var rs = ps.executeQuery()) {
                    rs.next();
                    return new PiiEncryptionStatus(
                            sensitiveTypes.size(),
                            rs.getLong(1),
                            rs.getLong(2),
                            cipher.activeKeyId(),
                            cipher.allowPlaintextRead());
                }
            } finally {
                try {
                    conn.setReadOnly(false);
                } catch (SQLException ignored) {
                }
            }
        } catch (SQLException e) {
            throw sqlError(e);
        }
    }
    int reencryptSensitiveAggregates(int batchLimit) {
        if (batchLimit <= 0) {
            throw new IllegalArgumentException("batchLimit must be > 0");
        }
        List<String> sensitiveTypes = AggregateEnvelopeCipher.SENSITIVE_TYPES.stream().sorted().toList();
        String placeholders = String.join(",", Collections.nCopies(sensitiveTypes.size(), "?"));
        String selectSql = "SELECT aggregate_type, aggregate_id, version, payload, payload_schema_version FROM aggregate_snapshot "
                + "WHERE aggregate_type IN (" + placeholders + ") "
                + "AND (aggregate_type > ? OR (aggregate_type = ? AND aggregate_id > ?)) "
                + "AND NOT COALESCE(" + VALID_ENVELOPE_SQL_EXPR + " AND " + ACTIVE_KID_MATCH_SQL_EXPR + ", FALSE) "
                + "ORDER BY aggregate_type, aggregate_id LIMIT ?";
        int pageSize = Math.min(Math.max(batchLimit, 64), 500);
        String cursorType = "";
        String cursorId = "";
        int updatedTotal = 0;
        while (updatedTotal < batchLimit) {
            List<Candidate> rows;
            try (var conn = factory.open()) {
                conn.setAutoCommit(true);
                conn.setReadOnly(false);
                rows = fetchReencryptCandidates(conn, selectSql, sensitiveTypes, cursorType, cursorId, pageSize);
                if (rows.isEmpty()) {
                    break;
                }
                updatedTotal += reencryptPage(conn, rows, batchLimit - updatedTotal);
            } catch (SQLException e) {
                throw sqlError(e);
            }
            Candidate last = rows.get(rows.size() - 1);
            cursorType = last.type();
            cursorId = last.id();
            if (rows.size() < pageSize) {
                break;
            }
        }
        return updatedTotal;
    }

    private List<Candidate> fetchReencryptCandidates(
            Connection conn,
            String selectSql,
            List<String> sensitiveTypes,
            String cursorType,
            String cursorId,
            int pageSize) throws SQLException {
        var rows = new ArrayList<Candidate>(pageSize);
        try (var sel = conn.prepareStatement(selectSql)) {
            int idx = 1;
            for (String type : sensitiveTypes) {
                sel.setString(idx++, type);
            }
            sel.setString(idx++, cursorType);
            sel.setString(idx++, cursorType);
            sel.setString(idx++, cursorId);
            sel.setString(idx++, cipher.activeKeyId());
            sel.setInt(idx, pageSize);
            try (var rs = sel.executeQuery()) {
                while (rs.next()) {
                    int schemaVersion = rs.getInt(5);
                    JdbcSnapshotMapper.verifySchemaVersion(schemaVersion);
                    rows.add(new Candidate(
                            rs.getString(1), rs.getString(2), rs.getLong(3), rs.getString(4), schemaVersion));
                }
            }
        }
        return rows;
    }

    private int reencryptPage(Connection conn, List<Candidate> rows, int remainingLimit) throws SQLException {
        int updated = 0;
        try (var upd = conn.prepareStatement(UPDATE_SQL);
                var reread = conn.prepareStatement(REREAD_SQL)) {
            for (Candidate row : rows) {
                if (reencryptCandidateWithCas(upd, reread, row)) {
                    updated++;
                }
                if (updated >= remainingLimit) {
                    break;
                }
            }
        }
        return updated;
    }

    private boolean reencryptCandidateWithCas(PreparedStatement upd, PreparedStatement reread, Candidate initial)
            throws SQLException {
        Class<? extends Aggregate> typeClass = AggregateTypes.type(initial.type());
        Candidate current = initial;
        for (int casAttempt = 1; casAttempt <= MAX_REENCRYPT_CAS_ATTEMPTS; casAttempt++) {
            if (!cipher.needsReencryption(current.payload())) {
                return false;
            }
            String reencrypted = snapshots.reencrypt(typeClass, current.type(), current.id(), current.payload());
            upd.setString(1, reencrypted);
            upd.setString(2, current.type());
            upd.setString(3, current.id());
            upd.setLong(4, current.version());
            upd.setInt(5, current.schemaVersion());
            if (upd.executeUpdate() == 1) {
                return true;
            }
            current = rereadCandidate(reread, current.type(), current.id());
            if (current == null || !cipher.needsReencryption(current.payload())) {
                return false;
            }
        }
        throw new IllegalStateException(AggregateEnvelopeCipher.REENCRYPT_CONFLICT_CODE);
    }

    private Candidate rereadCandidate(PreparedStatement reread, String type, String id) throws SQLException {
        reread.setString(1, type);
        reread.setString(2, id);
        try (var latestRs = reread.executeQuery()) {
            if (!latestRs.next()) {
                return null;
            }
            int schemaVersion = latestRs.getInt(3);
            JdbcSnapshotMapper.verifySchemaVersion(schemaVersion);
            return new Candidate(type, id, latestRs.getLong(1), latestRs.getString(2), schemaVersion);
        }
    }
}
