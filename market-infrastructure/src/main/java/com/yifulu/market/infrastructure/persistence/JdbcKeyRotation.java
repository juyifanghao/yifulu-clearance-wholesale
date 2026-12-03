package com.yifulu.market.infrastructure.persistence;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.UnitOfWork.PiiEncryptionStatus;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import static com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork.sqlError;

final class JdbcKeyRotation {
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
        if (batchLimit <= 0)
            throw new IllegalArgumentException("batchLimit must be > 0");
        List<String> sensitiveTypes = AggregateEnvelopeCipher.SENSITIVE_TYPES.stream().sorted().toList();
        String placeholders = String.join(",", Collections.nCopies(sensitiveTypes.size(), "?"));
        String selectSql = "SELECT aggregate_type, aggregate_id, version, payload, payload_schema_version FROM aggregate_snapshot "
                + "WHERE aggregate_type IN (" + placeholders + ") "
                + "AND (aggregate_type > ? OR (aggregate_type = ? AND aggregate_id > ?)) "
                + "AND NOT COALESCE(" + VALID_ENVELOPE_SQL_EXPR + " AND " + ACTIVE_KID_MATCH_SQL_EXPR + ", FALSE) "
                + "ORDER BY aggregate_type, aggregate_id LIMIT ?";
        String rereadSql = "SELECT version, payload, payload_schema_version FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?";
        String updateSql = "UPDATE aggregate_snapshot SET payload=? "
                + "WHERE aggregate_type=? AND aggregate_id=? AND version=? AND payload_schema_version=?";
        int pageSize = Math.min(Math.max(batchLimit, 64), 500);
        String cursorType = "";
        String cursorId = "";
        int updatedTotal = 0;
        while (updatedTotal < batchLimit) {
            record Candidate(String type, String id, long version, String payload, int schemaVersion) {}
            var rows = new ArrayList<Candidate>(pageSize);
            try (var conn = factory.open()) {
                conn.setAutoCommit(true);
                conn.setReadOnly(false);
                try (var sel = conn.prepareStatement(selectSql)) {
                    int idx = 1;
                    for (String t : sensitiveTypes)
                        sel.setString(idx++, t);
                    sel.setString(idx++, cursorType);
                    sel.setString(idx++, cursorType);
                    sel.setString(idx++, cursorId);
                    sel.setString(idx++, cipher.activeKeyId());
                    sel.setInt(idx, pageSize);
                    try (var rs = sel.executeQuery()) {
                        while (rs.next()) {
                            int schemaVersion = rs.getInt(5);
                            JdbcSnapshotMapper.verifySchemaVersion(schemaVersion);
                            rows.add(new Candidate(rs.getString(1), rs.getString(2), rs.getLong(3), rs.getString(4),
                                    schemaVersion));
                        }
                    }
                }
                if (rows.isEmpty())
                    break;
                try (var upd = conn.prepareStatement(updateSql);
                        var reread = conn.prepareStatement(rereadSql)) {
                    for (Candidate row : rows) {
                        cursorType = row.type();
                        cursorId = row.id();
                        Class<? extends Aggregate> typeClass = AggregateTypes.type(row.type());
                        long currentVersion = row.version();
                        int schemaVersion = row.schemaVersion();
                        String currentPayload = row.payload();
                        boolean settled = false;
                        for (int casAttempt = 1; casAttempt <= MAX_REENCRYPT_CAS_ATTEMPTS; casAttempt++) {
                            if (!cipher.needsReencryption(currentPayload)) {
                                settled = true;
                                break;
                            }
                            String reencrypted = snapshots.reencrypt(typeClass, row.type(), row.id(), currentPayload);
                            upd.setString(1, reencrypted);
                            upd.setString(2, row.type());
                            upd.setString(3, row.id());
                            upd.setLong(4, currentVersion);
                            upd.setInt(5, schemaVersion);
                            if (upd.executeUpdate() == 1) {
                                updatedTotal++;
                                settled = true;
                                break;
                            }
                            reread.setString(1, row.type());
                            reread.setString(2, row.id());
                            try (var latestRs = reread.executeQuery()) {
                                if (!latestRs.next()) {
                                    settled = true;
                                    break;
                                }
                                schemaVersion = latestRs.getInt(3);
                                JdbcSnapshotMapper.verifySchemaVersion(schemaVersion);
                                currentVersion = latestRs.getLong(1);
                                currentPayload = latestRs.getString(2);
                            }
                            if (!cipher.needsReencryption(currentPayload)) {
                                settled = true;
                                break;
                            }
                        }
                        if (!settled)
                            throw new IllegalStateException(AggregateEnvelopeCipher.REENCRYPT_CONFLICT_CODE);
                        if (updatedTotal >= batchLimit)
                            break;
                    }
                }
            } catch (SQLException e) {
                throw sqlError(e);
            }
            if (rows.size() < pageSize)
                break;
        }
        return updatedTotal;
    }
}
