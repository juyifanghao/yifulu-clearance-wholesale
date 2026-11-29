package com.yifulu.market.infrastructure.persistence;

import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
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
        long totalRows;
        long encryptedRows;
        long decodedTotal = 0L;
        long verifiedBlobs = 0L;
        Set<String> referencedKeys = new HashSet<>();

        try (Connection sharedConn = DriverManager.getConnection(jdbcUrl, dbUser, dbPassword)) {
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

            Connection nonClosing = nonClosingConnection(sharedConn);
            try (var uow = new JdbcUnitOfWork(() -> nonClosing, codec, cipher, null)) {
                String rawPiiKeys = env.get("PII_KEYS");
                if (rawPiiKeys != null && !rawPiiKeys.isBlank() && !cipher.allowPlaintextRead()) {
                    var piiStatus = uow.piiEncryptionStatus();
                    if (piiStatus.unencryptedCount() != 0L) {
                        throw new IllegalStateException(
                                "Restored database contains " + piiStatus.unencryptedCount()
                                        + " unencrypted sensitive row(s) with PII_ALLOW_PLAINTEXT_READ=false");
                    }
                }
                for (Class<? extends Aggregate> type : AggregateTypes.ALL) {
                    String cursor = null;
                    while (true) {
                        String currentCursor = cursor;
                        List<? extends Aggregate> page = uow.readOnly(
                                tx -> tx.query(type, new Repository.Query(null, null, null, currentCursor, 200)));
                        for (Aggregate agg : page) {
                            decodedTotal++;
                            if (agg instanceof Evidence ev) {
                                byte[] raw = blobStore.read(ev.storageKey());
                                if (raw.length != ev.sizeBytes()) {
                                    throw new IllegalStateException(
                                            "Restored evidence size mismatch for " + ev.id() + ": expected "
                                                    + ev.sizeBytes() + ", got " + raw.length);
                                }
                                String actualSha = Crypto.sha256Bytes(raw);
                                if (!actualSha.equalsIgnoreCase(ev.sha256())) {
                                    throw new IllegalStateException(
                                            "Restored evidence SHA-256 mismatch for " + ev.id());
                                }
                                referencedKeys.add(ev.storageKey());
                                verifiedBlobs++;
                            }
                        }
                        if (page.size() < 200) {
                            break;
                        }
                        cursor = page.get(page.size() - 1).id();
                    }
                }
            }
        }

        if (decodedTotal != totalRows) {
            throw new IllegalStateException(
                    "Decoded aggregate count (" + decodedTotal + ") != aggregate_snapshot rows (" + totalRows + ")");
        }
        // Only classify files after every authoritative row was decoded and its bytes verified.
        // The restore operator supplies an offline copy. Never delete from this inventory.
        List<String> unreferenced = new ArrayList<>();
        List<String> interrupted = new ArrayList<>();
        if (!Files.isDirectory(evidenceDir, LinkOption.NOFOLLOW_LINKS))
            throw new IllegalStateException("Expected an offline evidence directory");
        try (var entries = Files.newDirectoryStream(evidenceDir)) {
            for (Path entry : entries) {
                String name = entry.getFileName().toString();
                if (!name.matches("file_[0-9a-f]{32}\\.(bin|part)"))
                    continue;
                if (!Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS))
                    throw new IllegalStateException("Expected regular evidence file: " + name);
                if (name.endsWith(".part"))
                    interrupted.add(name);
                else if (!referencedKeys.contains(name))
                    unreferenced.add(name);
            }
        }
        unreferenced.sort(String::compareTo);
        interrupted.sort(String::compareTo);
        return new VerificationReport(totalRows, encryptedRows, decodedTotal, verifiedBlobs,
                List.copyOf(unreferenced), List.copyOf(interrupted));
    }

    private static Connection nonClosingConnection(Connection delegate) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, methodArgs) -> {
                    if ("close".equals(method.getName())) {
                        return null;
                    }
                    try {
                        return method.invoke(delegate, methodArgs);
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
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
