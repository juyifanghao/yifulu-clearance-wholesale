package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * S03 恢复完整性校验器：仅允许针对临时 {@code *_test} 恢复演练库运行，
 * 复用单条只读 JDBC 连接核验总行数、S05 信封密文全量解密与 AAD 绑定，以及私有证据文件 SHA-256 完整性。
 */
public final class RestoreIntegrityVerifier {
    public record VerificationReport(
            long totalSnapshotRows,
            long encryptedRows,
            long decodedAggregates,
            long verifiedEvidenceBlobs,
            List<String> unreferencedEvidenceFiles,
            List<String> interruptedEvidenceFiles) {}

    private RestoreIntegrityVerifier() {
    }

    private record SnapshotCounts(long totalRows, long encryptedRows) {}

    private record ScanProgress(long decodedTotal, long verifiedBlobs, Set<String> referencedKeys) {}

    record EvidenceInventory(List<String> unreferenced, List<String> interrupted) {}

    public static VerificationReport verify(
            String jdbcUrl,
            String dbUser,
            String dbPassword,
            Path evidenceDir,
            Map<String, String> env) throws Exception {
        Objects.requireNonNull(jdbcUrl, "jdbcUrl");
        if (!jdbcUrl.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?")) {
            throw new IllegalArgumentException(
                    "RestoreIntegrityVerifier only permits dedicated *_test schemas: " + jdbcUrl);
        }
        var codec = new RecordJsonCodec();
        String pickupSecret = env.getOrDefault("PICKUP_SECRET", "default-dev-pickup-secret-seed-00000000");
        AggregateEnvelopeCipher cipher = AggregateEnvelopeCipher.forReadOnlyVerification(env, pickupSecret, codec);
        LocalBlobStore blobStore = LocalBlobStore.forReadOnlyVerification(evidenceDir);

        SnapshotCounts counts;
        ScanProgress scan;
        try (Connection sharedConn = DriverManager.getConnection(jdbcUrl, dbUser, dbPassword)) {
            sharedConn.setReadOnly(true);
            sharedConn.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            sharedConn.setAutoCommit(false);
            counts = countSnapshots(sharedConn);
            scan = scanAndVerifySnapshots(sharedConn, codec, cipher, blobStore);
            sharedConn.rollback();
        }

        if (scan.decodedTotal() != counts.totalRows()) {
            throw new IllegalStateException(
                    "Decoded aggregate count (" + scan.decodedTotal() + ") != aggregate_snapshot rows ("
                            + counts.totalRows() + ")");
        }
        // Only classify files after every authoritative row was decoded and its bytes verified.
        // The restore operator supplies an offline copy. Never delete from this inventory.
        EvidenceInventory inventory = auditEvidenceDirectory(evidenceDir, scan.referencedKeys());
        return new VerificationReport(
                counts.totalRows(),
                counts.encryptedRows(),
                scan.decodedTotal(),
                scan.verifiedBlobs(),
                inventory.unreferenced(),
                inventory.interrupted());
    }

    private static SnapshotCounts countSnapshots(Connection sharedConn) throws SQLException {
        long totalRows;
        long encryptedRows;
        try (Statement st = sharedConn.createStatement()) {
            try (ResultSet rs = st.executeQuery("SELECT COUNT(*) FROM aggregate_snapshot")) {
                rs.next();
                totalRows = rs.getLong(1);
            }
            try (ResultSet rs = st.executeQuery(
                    "SELECT COUNT(*) FROM aggregate_snapshot WHERE JSON_CONTAINS_PATH(payload, 'one', '$._enc')")) {
                rs.next();
                encryptedRows = rs.getLong(1);
            }
        }
        return new SnapshotCounts(totalRows, encryptedRows);
    }

    private static ScanProgress scanAndVerifySnapshots(
            Connection sharedConn,
            RecordJsonCodec codec,
            AggregateEnvelopeCipher cipher,
            LocalBlobStore blobStore) throws SQLException {
        var mapper = new JdbcSnapshotMapper(codec, cipher);
        String schemaVersion = schemaVersionExpression(sharedConn);
        String envelopeValid = cipher.allowPlaintextRead() ? "TRUE" : JdbcKeyRotation.VALID_ENVELOPE_SQL_EXPR;
        String sql = "SELECT aggregate_type,aggregate_id,owner_id,merchant_id,aggregate_state,version,"
                + schemaVersion + ",payload," + envelopeValid
                + " FROM aggregate_snapshot ORDER BY aggregate_type,aggregate_id";
        long decodedTotal = 0L;
        long verifiedBlobs = 0L;
        Set<String> referencedKeys = new HashSet<>();
        try (var scan = sharedConn.prepareStatement(sql, ResultSet.TYPE_FORWARD_ONLY, ResultSet.CONCUR_READ_ONLY)) {
            // Connector/J streams forward-only rows with this fetch size.
            scan.setFetchSize(Integer.MIN_VALUE);
            try (var row = scan.executeQuery()) {
                while (row.next()) {
                    decodedTotal++;
                    if (verifySnapshotRow(row, codec, cipher, mapper, blobStore, referencedKeys)) {
                        verifiedBlobs++;
                    }
                }
            }
        }
        return new ScanProgress(decodedTotal, verifiedBlobs, referencedKeys);
    }

    static boolean verifySnapshotRow(
            ResultSet row,
            RecordJsonCodec codec,
            AggregateEnvelopeCipher cipher,
            JdbcSnapshotMapper mapper,
            LocalBlobStore blobStore,
            Set<String> referencedKeys) throws SQLException {
        String type = row.getString(1);
        JdbcSnapshotMapper.verifySchemaVersion(row.getInt(7));
        if (!row.getBoolean(9) && cipher.isSensitiveType(type)) {
            throw new IllegalStateException(AggregateEnvelopeCipher.PLAINTEXT_FORBIDDEN_CODE);
        }
        String id = row.getString(2);
        String plain = cipher.decryptIfNeeded(type, id, row.getString(8));
        Aggregate agg = mapper.decodeAndCheckId(AggregateTypes.type(type), id, plain);
        if (agg.version() != row.getLong(6)
                || !agg.ownerId().equals(row.getString(3))
                || !agg.merchantId().equals(row.getString(4))
                || !matchesStoredState(agg, row.getString(5), plain, codec)) {
            throw new IllegalStateException("Restored snapshot metadata mismatch for type " + type);
        }
        if (!(agg instanceof Evidence ev)) {
            return false;
        }
        byte[] raw = blobStore.read(ev.storageKey());
        if (raw.length != ev.sizeBytes()) {
            throw new IllegalStateException("Restored evidence size mismatch for " + ev.id());
        }
        if (!Crypto.sha256Bytes(raw).equalsIgnoreCase(ev.sha256())) {
            throw new IllegalStateException("Restored evidence SHA-256 mismatch for " + ev.id());
        }
        referencedKeys.add(ev.storageKey());
        return true;
    }

    static EvidenceInventory auditEvidenceDirectory(Path evidenceDir, Set<String> referencedKeys)
            throws Exception {
        if (!Files.isDirectory(evidenceDir, LinkOption.NOFOLLOW_LINKS)) {
            throw new IllegalStateException("Expected an offline evidence directory");
        }
        List<String> unreferenced = new ArrayList<>();
        List<String> interrupted = new ArrayList<>();
        try (var entries = Files.newDirectoryStream(evidenceDir)) {
            for (Path entry : entries) {
                String name = entry.getFileName().toString();
                if (!name.matches("file_[0-9a-f]{32}\\.(bin|part)")) {
                    continue;
                }
                if (!Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) {
                    throw new IllegalStateException("Expected regular evidence file: " + name);
                }
                if (name.endsWith(".part")) {
                    interrupted.add(name);
                } else if (!referencedKeys.contains(name)) {
                    unreferenced.add(name);
                }
            }
        }
        unreferenced.sort(String::compareTo);
        interrupted.sort(String::compareTo);
        return new EvidenceInventory(List.copyOf(unreferenced), List.copyOf(interrupted));
    }

    private static final Set<String> LEGACY_RECONCILIATION_FIELDS = Set.of(
            "id", "version", "ownerId", "merchantId", "createdAt", "sourceReference", "mismatches", "comparedRows");

    private static boolean matchesStoredState(Aggregate aggregate, String stored, String plain, RecordJsonCodec codec) {
        if (aggregate.state().equals(stored))
            return true;
        // Before period-windowed reconciliation, this exact record inherited Aggregate.state() = "".
        return aggregate instanceof Reconciliation && "".equals(stored)
                && codec.parse(plain) instanceof Map<?, ?> raw && raw.keySet().equals(LEGACY_RECONCILIATION_FIELDS);
    }

    private static String schemaVersionExpression(Connection connection) throws SQLException {
        try (Statement st = connection.createStatement()) {
            try (var column = st.executeQuery("SELECT COUNT(*) FROM information_schema.columns "
                    + "WHERE table_schema=DATABASE() AND table_name='aggregate_snapshot' "
                    + "AND column_name='payload_schema_version'")) {
                column.next();
                if (column.getInt(1) == 1)
                    return "payload_schema_version";
            }
            // V3 introduced the column with DEFAULT 1 for snapshots from the V1/V2 writer.
            try (var history = st
                    .executeQuery("SELECT MIN(version),MAX(version),COUNT(*) FROM market_schema_history")) {
                history.next();
                int latest = history.getInt(2);
                if (history.getInt(1) != 1 || latest > 2 || history.getInt(3) != latest)
                    throw new IllegalStateException("Missing payload_schema_version for restored schema history");
            }
            try (var tables = st.executeQuery("SELECT COUNT(*) FROM information_schema.tables "
                    + "WHERE table_schema=DATABASE() AND table_name='flyway_schema_history'")) {
                tables.next();
                if (tables.getInt(1) == 0)
                    return "1";
            }
            try (var history = st.executeQuery("SELECT COUNT(*) FROM flyway_schema_history "
                    + "WHERE CAST(version AS UNSIGNED) >= 3")) {
                history.next();
                if (history.getInt(1) != 0)
                    throw new IllegalStateException("Missing payload_schema_version for restored Flyway history");
            }
            return "1";
        }
    }

    public static void main(String[] args) throws Exception {
        String jdbcUrl = null;
        String dbUser = null;
        String dbPassword = null;
        Path evidenceDir = null;
        for (int flagIndex = 0; flagIndex < args.length; flagIndex += 2) {
            if (flagIndex + 1 >= args.length) {
                throw new IllegalArgumentException("Missing value for flag: " + args[flagIndex]);
            }
            switch (args[flagIndex]) {
                case "--jdbc-url" -> jdbcUrl = args[flagIndex + 1];
                case "--user" -> dbUser = args[flagIndex + 1];
                case "--password-env" -> dbPassword = System.getenv(args[flagIndex + 1]);
                case "--evidence-dir" -> evidenceDir = Path.of(args[flagIndex + 1]);
                default -> throw new IllegalArgumentException("Unknown flag: " + args[flagIndex]);
            }
        }
        if (jdbcUrl == null || dbUser == null || evidenceDir == null) {
            throw new IllegalArgumentException(
                    "Usage: RestoreIntegrityVerifier --jdbc-url <url> --user <user> --password-env <ENV> --evidence-dir <dir>");
        }
        if (dbPassword == null) {
            dbPassword = "";
        }
        Class.forName("com.mysql.cj.jdbc.Driver");
        VerificationReport report = verify(jdbcUrl, dbUser, dbPassword, evidenceDir, System.getenv());
        var out = new LinkedHashMap<String, Object>();
        out.put("status", "VERIFIED");
        out.put("totalSnapshotRows", report.totalSnapshotRows());
        out.put("encryptedRows", report.encryptedRows());
        out.put("decodedAggregates", report.decodedAggregates());
        out.put("verifiedEvidenceBlobs", report.verifiedEvidenceBlobs());
        out.put("unreferencedEvidenceFiles", report.unreferencedEvidenceFiles());
        out.put("interruptedEvidenceFiles", report.interruptedEvidenceFiles());
        System.out.println(new RecordJsonCodec().encode(out));
    }
}
