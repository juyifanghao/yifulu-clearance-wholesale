package com.yifulu.market.infrastructure.persistence;

import com.fasterxml.jackson.annotation.JsonPropertyOrder;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.json.JsonWriteFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.shared.adapter.port.ObjectStorageAccessPort.StorageVisibility;
import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.mybatis.pii.PiiEncryptedColumn;
import com.yifulu.market.infrastructure.security.BackupArchiveCipher;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import com.yifulu.market.infrastructure.storage.s3.S3ObjectKeyGuard;
import java.io.IOException;
import java.io.InputStream;
import java.net.JarURLConnection;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.sql.Statement;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.EnumMap;
import java.util.Enumeration;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import net.sf.jsqlparser.JSQLParserException;
import net.sf.jsqlparser.parser.AbstractJSqlParser;
import net.sf.jsqlparser.parser.CCJSqlParserConstants;
import net.sf.jsqlparser.parser.CCJSqlParserTokenManager;
import net.sf.jsqlparser.parser.CCJSqlParserUtil;
import net.sf.jsqlparser.parser.Token;
import net.sf.jsqlparser.parser.TokenMgrException;
import net.sf.jsqlparser.schema.Table;
import net.sf.jsqlparser.statement.Statements;
import net.sf.jsqlparser.statement.UnsupportedStatement;
import net.sf.jsqlparser.statement.alter.Alter;
import net.sf.jsqlparser.statement.alter.AlterExpression;
import net.sf.jsqlparser.statement.alter.AlterOperation;
import net.sf.jsqlparser.statement.alter.RenameTableStatement;
import net.sf.jsqlparser.statement.create.table.ColumnDefinition;
import net.sf.jsqlparser.statement.create.table.CreateTable;
import net.sf.jsqlparser.statement.drop.Drop;

/**
 * S03 恢复完整性校验器（mysql-v2 透明关系基线）：仅允许针对临时 {@code *_test} 恢复演练库运行，
 * 复用单条只读 JDBC 连接核验从 {@code db/migration-v2/V*.sql} 动态派生的关系表基线、Flyway 迁移历史、
 * 与 {@link PiiEncryptedColumn} 及盲索引映射双向对账的强敏感 PII 加密列全量 AES-256-GCM 解密与 AAD 绑定，
 * 以及 {@code evidence} 表元数据、目录摘要与本地/S3 证据对象完整性。
 */
public final class RestoreIntegrityVerifier {
    public static final String STORAGE_BACKEND_LOCAL = "local";
    public static final String STORAGE_BACKEND_S3 = "s3";

    private static final String DEV_DERIVED_KEY_ID = "dev-derived";
    private static final String MIGRATIONS_CLASSPATH_PREFIX = "db/migration-v2/";
    private static final Pattern TEST_JDBC_URL_PATTERN = Pattern.compile(
            "^jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?$");
    private static final Pattern LEGACY_EVIDENCE_FILE_PATTERN = Pattern.compile("^file_[0-9a-f]{32}\\.bin$");
    private static final Pattern ALLOWED_EVIDENCE_EXT_PATTERN = Pattern.compile(
            ".*\\.(?:jpg|jpeg|png|webp|pdf|bin)$");
    private static final Pattern HEX_256_LOWER_OR_UPPER = Pattern.compile("^[0-9a-fA-F]{64}$");
    private static final Pattern MIGRATION_FILE_PATTERN = Pattern.compile("^V([0-9]+(?:[._][0-9]+)*)__.+\\.sql$");
    private static final ObjectMapper JSON_MAPPER = JsonMapper.builder()
            .disable(JsonWriteFeature.WRITE_HEX_UPPER_CASE)
            .build();

    private static final Map<PiiEncryptedColumn, BlindIndexSpec> BLIND_INDEX_SPECS = buildBlindIndexSpecs();

    private static final Set<String> RETIRED_V1_TABLES = Set.of(
            "aggregate_snapshot",
            "unique_claim",
            "catalog_projection",
            "catalog_rebuild_state",
            "dashboard_order_fact",
            "dashboard_payment_fact",
            "dashboard_refund_fact",
            "dashboard_rebuild_state",
            "market_schema_history",
            "outbox_event",
            "role_definition",
            "role_definition_permission",
            "role_binding",
            "permission_revision",
            "checkout_quote",
            "listing");

    public record VerificationReport(
            int tableCount,
            String flywaySchemaVersion,
            String storageBackend,
            int sensitiveColumnCount,
            long totalPiiCells,
            long encryptedPiiCells,
            long decryptedPiiCells,
            long unencryptedPiiCells,
            long staleKeyPiiCells,
            boolean allowPlaintextRead,
            String activeKeyId,
            long evidenceRowCount,
            String evidenceCatalogSha256,
            long verifiedEvidenceBlobs,
            List<String> unreferencedEvidenceFiles,
            List<String> interruptedEvidenceFiles) {}

    public record EvidenceCatalogRow(
            String id,
            String storageKey,
            long sizeBytes,
            String sha256,
            String purpose,
            String mediaType) {}

    public record TableColumn(String tableName, String columnName) {
        @Override
        public String toString() {
            return tableName + "." + columnName;
        }
    }

    public record MigrationSchemaSpec(
            Set<String> tables,
            Set<TableColumn> encryptedColumns,
            Set<TableColumn> blindIndexColumns,
            String latestVersion) {}

    @JsonPropertyOrder({"id", "mediaType", "purpose", "sha256", "sizeBytes", "storageKey"})
    private record CanonicalCatalogEntry(
            String id,
            String mediaType,
            String purpose,
            String sha256,
            long sizeBytes,
            String storageKey) {}

    /**
     * MySQL 8 DDL token-stream adapter on top of JSqlParser's official lexer:
     * <ul>
     *   <li>Rewrites unquoted {@code DROP CHECK <symbol>} (MySQL 8.0.16+) to {@code DROP CONSTRAINT <symbol>}.</li>
     *   <li>Rewrites unquoted {@code DROP FOREIGN KEY <symbol>} (when not followed by {@code (}) to
     *       {@code DROP CONSTRAINT <symbol>}, preserving parenthesized {@code DROP FOREIGN KEY (col)} untouched.</li>
     * </ul>
     * Operates purely on lexed keyword tokens, leaving comments, string literals, and quoted identifiers untouched.
     */
    private static final class MysqlDdlTokenManager extends CCJSqlParserTokenManager {
        private final CCJSqlParserTokenManager delegate;
        private final Deque<Token> pending = new ArrayDeque<>();
        private int lastTokenKind = -1;

        MysqlDdlTokenManager(CCJSqlParserTokenManager delegate) {
            super(null);
            this.delegate = delegate;
            this.configuration = delegate.configuration;
        }

        private Token nextRawToken() {
            return pending.isEmpty() ? delegate.getNextToken() : pending.removeFirst();
        }

        @Override
        public Token getNextToken() {
            Token token = nextRawToken();
            if (lastTokenKind == CCJSqlParserConstants.K_DROP
                    && token.kind == CCJSqlParserConstants.K_CHECK) {
                token.kind = CCJSqlParserConstants.K_CONSTRAINT;
            } else if (lastTokenKind == CCJSqlParserConstants.K_DROP
                    && token.kind == CCJSqlParserConstants.K_FOREIGN) {
                Token second = nextRawToken();
                if (second.kind == CCJSqlParserConstants.K_KEY) {
                    Token third = nextRawToken();
                    if (third.kind != CCJSqlParserConstants.OPENING_BRACKET) {
                        token.kind = CCJSqlParserConstants.K_CONSTRAINT;
                        pending.addFirst(third);
                    } else {
                        pending.addFirst(third);
                        pending.addFirst(second);
                    }
                } else {
                    pending.addFirst(second);
                }
            }
            lastTokenKind = token.kind;
            return token;
        }

        @Override
        public void SwitchTo(int lexState) {
            delegate.SwitchTo(lexState);
        }
    }

    private record BlindIndexSpec(String bidxColumn, BlindIndexScope scope, boolean checkOrphanWhenEncNull) {}

    private record MigrationScript(String version, String sql) {}

    private record EvidenceInventory(List<String> unreferenced, List<String> interrupted) {}

    private record SchemaCheckResult(int tableCount, String flywaySchemaVersion) {}

    private record PiiAuditResult(
            long totalCells,
            long encryptedCells,
            long decryptedCells,
            long unencryptedCells,
            long staleKeyCells) {}

    private record EvidenceCheckResult(
            long rowCount,
            String catalogSha256,
            long verifiedBlobs,
            Set<String> referencedKeys) {}

    private record CipherResolution(
            FieldCipher fieldCipher,
            boolean activeKeyIdConfigured,
            BlindIndexHasher blindIndexHasher,
            boolean allowPlaintextRead) {
        String activeKeyId() {
            return activeKeyIdConfigured && fieldCipher != null ? fieldCipher.activeKeyId() : null;
        }
    }

    private RestoreIntegrityVerifier() {
    }

    public static VerificationReport verify(
            String jdbcUrl,
            String dbUser,
            String dbPassword,
            Path evidenceDir,
            Map<String, String> env) throws Exception {
        return verify(jdbcUrl, dbUser, dbPassword, evidenceDir, STORAGE_BACKEND_LOCAL, null, null, env);
    }

    public static VerificationReport verify(
            String jdbcUrl,
            String dbUser,
            String dbPassword,
            Path evidenceDir,
            String storageBackend,
            Long expectedEvidenceCount,
            String expectedCatalogSha256,
            Map<String, String> env) throws Exception {
        return verify(
                jdbcUrl,
                dbUser,
                dbPassword,
                evidenceDir,
                storageBackend,
                expectedEvidenceCount,
                expectedCatalogSha256,
                null,
                env);
    }

    public static VerificationReport verify(
            String jdbcUrl,
            String dbUser,
            String dbPassword,
            Path evidenceDir,
            String storageBackend,
            Long expectedEvidenceCount,
            String expectedCatalogSha256,
            Path migrationsDir,
            Map<String, String> env) throws Exception {
        Objects.requireNonNull(jdbcUrl, "jdbcUrl");
        Objects.requireNonNull(env, "env");
        if (!TEST_JDBC_URL_PATTERN.matcher(jdbcUrl).matches()) {
            throw new IllegalArgumentException(
                    "RestoreIntegrityVerifier only permits dedicated *_test schemas: " + jdbcUrl);
        }
        String normalizedBackend = normalizeStorageBackend(storageBackend);
        if (STORAGE_BACKEND_LOCAL.equals(normalizedBackend) && evidenceDir == null) {
            throw new IllegalArgumentException("--evidence-dir is required when storage-backend is local");
        }
        if (expectedCatalogSha256 != null
                && !expectedCatalogSha256.isBlank()
                && !HEX_256_LOWER_OR_UPPER.matcher(expectedCatalogSha256.strip()).matches()) {
            throw new IllegalArgumentException("Invalid --expected-catalog-sha256: must be 64-char hex");
        }

        MigrationSchemaSpec schemaSpec = migrationsDir != null
                ? loadMigrationSchema(migrationsDir)
                : loadDefaultMigrationSchema(env);
        CipherResolution crypto = resolveCrypto(env);
        LocalBlobStore blobStore = STORAGE_BACKEND_LOCAL.equals(normalizedBackend)
                ? LocalBlobStore.forReadOnlyVerification(evidenceDir)
                : null;

        try (Connection sharedConn = DriverManager.getConnection(jdbcUrl, dbUser, dbPassword)) {
            return verifyWithConnection(
                    sharedConn,
                    evidenceDir,
                    blobStore,
                    normalizedBackend,
                    expectedEvidenceCount,
                    expectedCatalogSha256,
                    crypto,
                    schemaSpec);
        }
    }

    static VerificationReport verifyWithConnection(
            Connection sharedConn,
            Path evidenceDir,
            LocalBlobStore blobStore,
            String storageBackend,
            Long expectedEvidenceCount,
            String expectedCatalogSha256,
            CipherResolution crypto) throws Exception {
        return verifyWithConnection(
                sharedConn,
                evidenceDir,
                blobStore,
                storageBackend,
                expectedEvidenceCount,
                expectedCatalogSha256,
                crypto,
                loadDefaultMigrationSchema(Map.of()));
    }

    static VerificationReport verifyWithConnection(
            Connection sharedConn,
            Path evidenceDir,
            LocalBlobStore blobStore,
            String storageBackend,
            Long expectedEvidenceCount,
            String expectedCatalogSha256,
            CipherResolution crypto,
            MigrationSchemaSpec schemaSpec) throws Exception {
        Objects.requireNonNull(schemaSpec, "schemaSpec");
        verifyPiiMetadataMatchesMigrations(schemaSpec);
        sharedConn.setReadOnly(true);
        sharedConn.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
        sharedConn.setAutoCommit(false);
        try {
            SchemaCheckResult schema = verifyMysqlV2Schema(sharedConn, schemaSpec);
            PiiAuditResult pii = auditPiiColumns(sharedConn, crypto);
            EvidenceCheckResult evidence = verifyEvidence(
                    sharedConn,
                    blobStore,
                    storageBackend,
                    expectedEvidenceCount,
                    expectedCatalogSha256);
            sharedConn.rollback();

            EvidenceInventory inventory = STORAGE_BACKEND_LOCAL.equals(storageBackend)
                    ? auditEvidenceDirectory(evidenceDir, evidence.referencedKeys())
                    : new EvidenceInventory(List.of(), List.of());

            return new VerificationReport(
                    schema.tableCount(),
                    schema.flywaySchemaVersion(),
                    storageBackend,
                    PiiEncryptedColumn.values().length,
                    pii.totalCells(),
                    pii.encryptedCells(),
                    pii.decryptedCells(),
                    pii.unencryptedCells(),
                    pii.staleKeyCells(),
                    crypto.allowPlaintextRead(),
                    crypto.activeKeyId(),
                    evidence.rowCount(),
                    evidence.catalogSha256(),
                    evidence.verifiedBlobs(),
                    inventory.unreferenced(),
                    inventory.interrupted());
        } catch (Exception ex) {
            try {
                sharedConn.rollback();
            } catch (SQLException suppressed) {
                ex.addSuppressed(suppressed);
            }
            throw ex;
        }
    }

    static String normalizeStorageBackend(String rawBackend) {
        String normalized = (rawBackend == null || rawBackend.isBlank())
                ? STORAGE_BACKEND_LOCAL
                : rawBackend.strip().toLowerCase(Locale.ROOT);
        if (!STORAGE_BACKEND_LOCAL.equals(normalized) && !STORAGE_BACKEND_S3.equals(normalized)) {
            throw new IllegalArgumentException(
                    "Unsupported storage backend: " + rawBackend + " (expected local or s3)");
        }
        return normalized;
    }

    static boolean parseAllowPlaintextRead(Map<String, String> env, boolean liveMode) {
        String raw = env.get("PII_ALLOW_PLAINTEXT_READ");
        if (raw == null || raw.isBlank()) {
            return !liveMode;
        }
        String normalized = raw.strip().toLowerCase(Locale.ROOT);
        if ("true".equals(normalized)) {
            return true;
        }
        if ("false".equals(normalized)) {
            return false;
        }
        throw new IllegalArgumentException(
                "Invalid PII_ALLOW_PLAINTEXT_READ (expected true or false): " + raw.strip());
    }

    static CipherResolution resolveCrypto(Map<String, String> env) {
        boolean liveMode = Boolean.parseBoolean(env.getOrDefault("LIVE_MODE", "false"));
        boolean allowPlaintextRead = parseAllowPlaintextRead(env, liveMode);
        String rawPiiKeys = env.get("PII_KEYS");
        String configuredActiveId = env.get("PII_ACTIVE_KEY_ID");

        String pickupSecret = env.get("PICKUP_SECRET");
        FieldCipher fieldCipher = null;
        boolean activeKeyIdConfigured = false;
        if (rawPiiKeys != null && !rawPiiKeys.isBlank()) {
            String resolvedActiveId;
            if (configuredActiveId != null && !configuredActiveId.isBlank()) {
                resolvedActiveId = configuredActiveId.strip();
                activeKeyIdConfigured = true;
            } else {
                List<String> keyIds = extractKeyIds(rawPiiKeys);
                if (keyIds.isEmpty()) {
                    throw new IllegalArgumentException("Malformed PII_KEYS specification");
                }
                resolvedActiveId = keyIds.get(keyIds.size() - 1);
                activeKeyIdConfigured = keyIds.size() == 1;
            }
            fieldCipher = FieldCipher.fromKeyringSpec(rawPiiKeys, resolvedActiveId);
        } else if (liveMode) {
            throw new IllegalArgumentException("LIVE_MODE=true requires PII_KEYS");
        } else {
            if (pickupSecret != null && pickupSecret.length() >= 32) {
                byte[] devKey = sha256("yfl-v2-field-aes:" + pickupSecret);
                fieldCipher = FieldCipher.fromKeyring(Map.of(DEV_DERIVED_KEY_ID, devKey), DEV_DERIVED_KEY_ID);
                activeKeyIdConfigured = true;
            } else if (!allowPlaintextRead) {
                throw new IllegalArgumentException(
                        "PII_KEYS (or dev PICKUP_SECRET >= 32 chars) is required when PII_ALLOW_PLAINTEXT_READ=false");
            }
        }

        byte[] backupKey = null;
        String rawBackupKey = env.get(BackupArchiveCipher.ENV_KEY_NAME);
        if (rawBackupKey != null && !rawBackupKey.isBlank()) {
            backupKey = BackupArchiveCipher.parseKey(rawBackupKey);
            if (fieldCipher != null && fieldCipher.sharesKeyMaterial(backupKey)) {
                throw new IllegalStateException(
                        "BACKUP_ENCRYPTION_KEY must not reuse any key in PII_KEYS (key separation violation)");
            }
        }

        BlindIndexHasher blindIndexHasher = null;
        String rawBlindIndexKey = env.get("PII_BLIND_INDEX_KEY");
        if (rawBlindIndexKey != null && !rawBlindIndexKey.isBlank()) {
            byte[] bidxKey = FieldCipher.decodeKeyBytes(rawBlindIndexKey, "PII_BLIND_INDEX_KEY");
            if (backupKey != null && MessageDigest.isEqual(bidxKey, backupKey)) {
                throw new IllegalStateException(
                        "PII_BLIND_INDEX_KEY must not reuse BACKUP_ENCRYPTION_KEY");
            }
            if (fieldCipher != null) {
                blindIndexHasher = BlindIndexHasher.create(bidxKey, fieldCipher);
            }
        } else if (!liveMode && pickupSecret != null && pickupSecret.length() >= 32 && fieldCipher != null) {
            byte[] devBidxKey = sha256("yfl-v2-blind-index:" + pickupSecret);
            if (backupKey != null && MessageDigest.isEqual(devBidxKey, backupKey)) {
                throw new IllegalStateException(
                        "Derived dev blind-index key must not reuse BACKUP_ENCRYPTION_KEY");
            }
            blindIndexHasher = BlindIndexHasher.create(devBidxKey, fieldCipher);
        }

        return new CipherResolution(fieldCipher, activeKeyIdConfigured, blindIndexHasher, allowPlaintextRead);
    }

    private static List<String> extractKeyIds(String rawKeyringSpec) {
        List<String> keyIds = new ArrayList<>();
        for (String rawEntry : rawKeyringSpec.split(",")) {
            String trimmed = rawEntry.strip();
            if (trimmed.isEmpty()) {
                continue;
            }
            int colon = trimmed.indexOf(':');
            if (colon <= 0 || colon == trimmed.length() - 1) {
                throw new IllegalArgumentException("Malformed PII_KEYS entry (expected <keyId>:<key>)");
            }
            keyIds.add(trimmed.substring(0, colon).strip());
        }
        return keyIds;
    }

    private static Map<PiiEncryptedColumn, BlindIndexSpec> buildBlindIndexSpecs() {
        var specs = new EnumMap<PiiEncryptedColumn, BlindIndexSpec>(PiiEncryptedColumn.class);
        specs.put(PiiEncryptedColumn.USER_ACCOUNT_PHONE,
                new BlindIndexSpec("phone_bidx", BlindIndexScope.PHONE, true));
        specs.put(PiiEncryptedColumn.ORDER_PHONE,
                new BlindIndexSpec("phone_bidx", BlindIndexScope.PHONE, false));
        specs.put(PiiEncryptedColumn.INVOICE_PROFILE_BANK_ACCOUNT,
                new BlindIndexSpec("bank_account_bidx", BlindIndexScope.BANK_ACCOUNT, true));
        return Map.copyOf(specs);
    }

    static MigrationSchemaSpec loadDefaultMigrationSchema(Map<String, String> env) throws IOException {
        Path fsDir = resolveFilesystemMigrationsDir(env);
        if (fsDir != null) {
            return loadMigrationSchema(fsDir);
        }
        List<MigrationScript> classpathScripts = loadMigrationsFromClasspath();
        if (!classpathScripts.isEmpty()) {
            return parseMigrationScripts(classpathScripts);
        }
        throw new IllegalStateException(
                "Cannot locate db/migration-v2/V*.sql migrations; pass --migrations-dir or run from repository root");
    }

    static MigrationSchemaSpec loadMigrationSchema(Path migrationsDir) throws IOException {
        Objects.requireNonNull(migrationsDir, "migrationsDir");
        if (!Files.isDirectory(migrationsDir)) {
            throw new IllegalStateException("Migrations directory does not exist: " + migrationsDir);
        }
        List<MigrationScript> scripts = new ArrayList<>();
        try (var stream = Files.list(migrationsDir)) {
            for (Path entry : stream.toList()) {
                if (!Files.isRegularFile(entry)) {
                    continue;
                }
                Matcher matcher = MIGRATION_FILE_PATTERN.matcher(entry.getFileName().toString());
                if (matcher.matches()) {
                    scripts.add(new MigrationScript(
                            matcher.group(1).replace('_', '.'),
                            Files.readString(entry, StandardCharsets.UTF_8)));
                }
            }
        }
        if (scripts.isEmpty()) {
            throw new IllegalStateException("No V*.sql migrations found in: " + migrationsDir);
        }
        return parseMigrationScripts(scripts);
    }

    private static Path resolveFilesystemMigrationsDir(Map<String, String> env) throws IOException {
        String configuredLocations = env == null ? null : env.get("FLYWAY_LOCATIONS");
        if (configuredLocations != null && !configuredLocations.isBlank()) {
            for (String rawLoc : configuredLocations.split(",")) {
                String trimmed = rawLoc.strip();
                if (trimmed.startsWith("filesystem:")) {
                    Path candidate = Path.of(trimmed.substring("filesystem:".length()));
                    if (containsMigrationSql(candidate)) {
                        return candidate;
                    }
                }
            }
        }
        for (Path candidate : List.of(
                Path.of("db", "migration-v2"),
                Path.of("..", "db", "migration-v2"),
                Path.of("..", "..", "db", "migration-v2"))) {
            if (containsMigrationSql(candidate)) {
                return candidate;
            }
        }
        return null;
    }

    private static boolean containsMigrationSql(Path dir) throws IOException {
        if (!Files.isDirectory(dir)) {
            return false;
        }
        try (var stream = Files.list(dir)) {
            return stream.anyMatch(p -> Files.isRegularFile(p)
                    && MIGRATION_FILE_PATTERN.matcher(p.getFileName().toString()).matches());
        }
    }

    private static List<MigrationScript> loadMigrationsFromClasspath() throws IOException {
        URL marker = RestoreIntegrityVerifier.class.getClassLoader()
                .getResource(MIGRATIONS_CLASSPATH_PREFIX + "V1__baseline.sql");
        if (marker == null) {
            return List.of();
        }
        if ("file".equalsIgnoreCase(marker.getProtocol())) {
            try {
                Path dir = Path.of(marker.toURI()).getParent();
                return dir != null && Files.isDirectory(dir) ? readMigrationFiles(dir) : List.of();
            } catch (URISyntaxException ex) {
                throw new IOException("Invalid classpath migration directory URI", ex);
            }
        }
        if ("jar".equalsIgnoreCase(marker.getProtocol())) {
            return readMigrationsFromJar(marker);
        }
        return List.of();
    }

    private static List<MigrationScript> readMigrationFiles(Path dir) throws IOException {
        List<MigrationScript> scripts = new ArrayList<>();
        try (var stream = Files.list(dir)) {
            for (Path p : stream.toList()) {
                Matcher matcher = MIGRATION_FILE_PATTERN.matcher(p.getFileName().toString());
                if (Files.isRegularFile(p) && matcher.matches()) {
                    scripts.add(new MigrationScript(
                            matcher.group(1).replace('_', '.'),
                            Files.readString(p, StandardCharsets.UTF_8)));
                }
            }
        }
        return scripts;
    }

    private static List<MigrationScript> readMigrationsFromJar(URL marker) throws IOException {
        List<MigrationScript> scripts = new ArrayList<>();
        var conn = (JarURLConnection) marker.openConnection();
        String markerName = conn.getEntryName();
        int slash = markerName.lastIndexOf('/');
        String prefix = slash >= 0 ? markerName.substring(0, slash + 1) : "";
        try (JarFile jar = conn.getJarFile()) {
            Enumeration<JarEntry> entries = jar.entries();
            while (entries.hasMoreElements()) {
                JarEntry entry = entries.nextElement();
                String name = entry.getName();
                if (entry.isDirectory() || !name.startsWith(prefix)) {
                    continue;
                }
                String fileName = name.substring(prefix.length());
                if (fileName.contains("/")) {
                    continue;
                }
                Matcher matcher = MIGRATION_FILE_PATTERN.matcher(fileName);
                if (!matcher.matches()) {
                    continue;
                }
                try (InputStream in = jar.getInputStream(entry)) {
                    String sql = new String(in.readAllBytes(), StandardCharsets.UTF_8);
                    scripts.add(new MigrationScript(matcher.group(1).replace('_', '.'), sql));
                }
            }
        }
        return scripts;
    }

    private static MigrationSchemaSpec parseMigrationScripts(List<MigrationScript> scripts) {
        List<MigrationScript> ordered = new ArrayList<>(scripts);
        ordered.sort((a, b) -> compareMigrationVersions(a.version(), b.version()));

        Set<String> tables = new TreeSet<>();
        Set<TableColumn> encCols = new TreeSet<>(
                Comparator.comparing(TableColumn::tableName).thenComparing(TableColumn::columnName));
        Set<TableColumn> bidxCols = new TreeSet<>(
                Comparator.comparing(TableColumn::tableName).thenComparing(TableColumn::columnName));

        for (MigrationScript script : ordered) {
            Statements statements = parseMysqlMigrationStatements(script);
            for (net.sf.jsqlparser.statement.Statement stmt : statements) {
                if (stmt != null) {
                    applyDdlStatement(script.version(), stmt, tables, encCols, bidxCols);
                }
            }
        }
        if (tables.isEmpty()) {
            throw new IllegalStateException("Parsed zero tables from migration scripts");
        }
        String latestVersion = ordered.get(ordered.size() - 1).version();
        return new MigrationSchemaSpec(
                Set.copyOf(tables),
                Set.copyOf(encCols),
                Set.copyOf(bidxCols),
                latestVersion);
    }

    private static Statements parseMysqlMigrationStatements(MigrationScript script) {
        try {
            return CCJSqlParserUtil.parseStatements(script.sql(), parser -> {
                parser.withDialect(AbstractJSqlParser.Dialect.MYSQL)
                        .withBackslashEscapeCharacter(true)
                        .withHashLineComments(true);
                parser.ReInit(new MysqlDdlTokenManager(parser.token_source));
            });
        } catch (JSQLParserException | TokenMgrException ex) {
            throw new IllegalStateException(
                    "Failed to parse MySQL migration V" + script.version() + " DDL with JSqlParser", ex);
        }
    }

    /** 基于 JSqlParser AST 解析 MySQL 8 迁移 DDL（CREATE/CREATE LIKE/DROP/RENAME/ALTER），遇到非法或未识别语句严格 Fail-Closed。 */
    private static void applyDdlStatement(
            String version,
            net.sf.jsqlparser.statement.Statement stmt,
            Set<String> tables,
            Set<TableColumn> encCols,
            Set<TableColumn> bidxCols) {
        if (stmt instanceof UnsupportedStatement) {
            throw new IllegalStateException(
                    "Unsupported DDL statement in migration V" + version + ": " + stmt);
        }
        if (stmt instanceof CreateTable createTable) {
            applyCreateTable(createTable, tables, encCols, bidxCols);
            return;
        }
        if (stmt instanceof Drop drop) {
            applyDropStatement(drop, tables, encCols, bidxCols);
            return;
        }
        if (stmt instanceof RenameTableStatement renameStmt) {
            for (Map.Entry<Table, Table> entry : renameStmt.getTableNames()) {
                renameTable(
                        normalizeSqlIdentifier(entry.getKey()),
                        normalizeSqlIdentifier(entry.getValue()),
                        tables,
                        encCols,
                        bidxCols);
            }
            return;
        }
        if (stmt instanceof Alter alter) {
            applyAlterStatement(version, alter, tables, encCols, bidxCols);
        }
    }

    private static void applyCreateTable(
            CreateTable createTable,
            Set<String> tables,
            Set<TableColumn> encCols,
            Set<TableColumn> bidxCols) {
        List<String> createOptions = createTable.getCreateOptionsStrings();
        if (createOptions != null
                && createOptions.stream().anyMatch(opt -> "TEMPORARY".equalsIgnoreCase(opt))) {
            return; // Skip CREATE TEMPORARY TABLE.
        }
        String tableName = normalizeSqlIdentifier(createTable.getTable());
        if (tableName.isEmpty()) {
            return;
        }
        tables.add(tableName);
        Table likeTable = createTable.getLikeTable();
        if (likeTable != null) {
            String sourceTable = normalizeSqlIdentifier(likeTable);
            copyTableColumns(sourceTable, tableName, encCols);
            copyTableColumns(sourceTable, tableName, bidxCols);
        }
        List<ColumnDefinition> colDefs = createTable.getColumnDefinitions();
        if (colDefs != null) {
            for (ColumnDefinition colDef : colDefs) {
                trackSensitiveColumn(tableName, normalizeSqlIdentifier(colDef.getColumnName()), encCols, bidxCols);
            }
        }
    }

    private static void applyDropStatement(
            Drop drop,
            Set<String> tables,
            Set<TableColumn> encCols,
            Set<TableColumn> bidxCols) {
        if (drop.isUsingTemporary()) {
            return; // Skip DROP TEMPORARY TABLE.
        }
        if (drop.getObjectType() != Drop.ObjectType.TABLE && !"TABLE".equalsIgnoreCase(drop.getType())) {
            return;
        }
        List<Table> droppedTables = drop.getNames();
        if (droppedTables == null || droppedTables.isEmpty()) {
            if (drop.getName() == null) {
                return;
            }
            droppedTables = List.of(drop.getName());
        }
        for (Table dropped : droppedTables) {
            String tableName = normalizeSqlIdentifier(dropped);
            if (!tableName.isEmpty()) {
                tables.remove(tableName);
                removeTableColumns(tableName, encCols, bidxCols);
            }
        }
    }

    private static void applyAlterStatement(
            String version,
            Alter alter,
            Set<String> tables,
            Set<TableColumn> encCols,
            Set<TableColumn> bidxCols) {
        String currentTable = normalizeSqlIdentifier(alter.getTable());
        List<AlterExpression> expressions = alter.getAlterExpressions();
        if (expressions == null) {
            return;
        }
        for (AlterExpression expr : expressions) {
            AlterOperation op = expr.getOperation();
            if (op == null || op == AlterOperation.UNSPECIFIC) {
                throw new IllegalStateException(
                        "Unrecognized ALTER TABLE clause in migration V" + version + ": " + expr);
            }
            switch (op) {
                case RENAME_TABLE -> {
                    if (expr.getNewTableName() != null) {
                        String newName = normalizeSqlIdentifier(expr.getNewTableName());
                        renameTable(currentTable, newName, tables, encCols, bidxCols);
                        currentTable = newName;
                    }
                }
                case ADD -> {
                    List<AlterExpression.ColumnDataType> addedCols = expr.getColDataTypeList();
                    if (addedCols != null) {
                        for (AlterExpression.ColumnDataType col : addedCols) {
                            trackSensitiveColumn(
                                    currentTable,
                                    normalizeSqlIdentifier(col.getColumnName()),
                                    encCols,
                                    bidxCols);
                        }
                    }
                }
                case DROP -> {
                    if (expr.getColumnName() != null
                            && expr.getIndex() == null
                            && expr.getConstraintName() == null) {
                        String colName = normalizeSqlIdentifier(expr.getColumnName());
                        encCols.remove(new TableColumn(currentTable, colName));
                        bidxCols.remove(new TableColumn(currentTable, colName));
                    }
                }
                case CHANGE -> {
                    String oldCol = expr.getColumnOldName();
                    if (oldCol != null) {
                        String normalizedOld = normalizeSqlIdentifier(oldCol);
                        encCols.remove(new TableColumn(currentTable, normalizedOld));
                        bidxCols.remove(new TableColumn(currentTable, normalizedOld));
                    }
                    List<AlterExpression.ColumnDataType> newCols = expr.getColDataTypeList();
                    if (newCols != null) {
                        for (AlterExpression.ColumnDataType col : newCols) {
                            trackSensitiveColumn(
                                    currentTable,
                                    normalizeSqlIdentifier(col.getColumnName()),
                                    encCols,
                                    bidxCols);
                        }
                    }
                }
                case RENAME -> {
                    if (expr.hasColumn() && expr.getColumnOldName() != null && expr.getColumnName() != null) {
                        String oldCol = normalizeSqlIdentifier(expr.getColumnOldName());
                        String newCol = normalizeSqlIdentifier(expr.getColumnName());
                        encCols.remove(new TableColumn(currentTable, oldCol));
                        bidxCols.remove(new TableColumn(currentTable, oldCol));
                        trackSensitiveColumn(currentTable, newCol, encCols, bidxCols);
                    } else if (expr.getNewTableName() != null) {
                        String newName = normalizeSqlIdentifier(expr.getNewTableName());
                        renameTable(currentTable, newName, tables, encCols, bidxCols);
                        currentTable = newName;
                    }
                }
                default -> {
                    // Index, constraint, partition, modify, and table-option clauses do not change table/column names.
                }
            }
        }
    }

    private static void copyTableColumns(String sourceTable, String targetTable, Set<TableColumn> columns) {
        List<TableColumn> copied = columns.stream()
                .filter(c -> c.tableName().equals(sourceTable))
                .map(c -> new TableColumn(targetTable, c.columnName()))
                .toList();
        columns.addAll(copied);
    }

    private static void renameTable(
            String oldName,
            String newName,
            Set<String> tables,
            Set<TableColumn> encCols,
            Set<TableColumn> bidxCols) {
        if (tables.remove(oldName)) {
            tables.add(newName);
        }
        renameColumns(oldName, newName, encCols);
        renameColumns(oldName, newName, bidxCols);
    }

    private static void renameColumns(String oldTable, String newTable, Set<TableColumn> columns) {
        List<TableColumn> moved = columns.stream()
                .filter(c -> c.tableName().equals(oldTable))
                .toList();
        for (TableColumn col : moved) {
            columns.remove(col);
            columns.add(new TableColumn(newTable, col.columnName()));
        }
    }

    private static void removeTableColumns(String tableName, Set<TableColumn> encCols, Set<TableColumn> bidxCols) {
        encCols.removeIf(c -> c.tableName().equals(tableName));
        bidxCols.removeIf(c -> c.tableName().equals(tableName));
    }

    private static void trackSensitiveColumn(
            String tableName,
            String colName,
            Set<TableColumn> encCols,
            Set<TableColumn> bidxCols) {
        if (colName.endsWith("_enc")) {
            encCols.add(new TableColumn(tableName, colName));
        } else if (colName.endsWith("_bidx")) {
            bidxCols.add(new TableColumn(tableName, colName));
        }
    }

    private static String normalizeSqlIdentifier(Table table) {
        if (table == null || table.getName() == null) {
            return "";
        }
        return normalizeSqlIdentifier(table.getName());
    }

    private static String normalizeSqlIdentifier(String raw) {
        if (raw == null) {
            return "";
        }
        String cleaned = raw.strip().replace("`", "").replace("\"", "");
        int dot = cleaned.lastIndexOf('.');
        if (dot >= 0 && dot < cleaned.length() - 1) {
            cleaned = cleaned.substring(dot + 1);
        }
        return cleaned.toLowerCase(Locale.ROOT);
    }

    private static int compareMigrationVersions(String a, String b) {
        String[] left = a.split("\\.");
        String[] right = b.split("\\.");
        int len = Math.max(left.length, right.length);
        for (int i = 0; i < len; i++) {
            int l = i < left.length ? Integer.parseInt(left[i]) : 0;
            int r = i < right.length ? Integer.parseInt(right[i]) : 0;
            if (l != r) {
                return Integer.compare(l, r);
            }
        }
        return 0;
    }

    static void verifyPiiMetadataMatchesMigrations(MigrationSchemaSpec schemaSpec) {
        Set<TableColumn> registeredEnc = new TreeSet<>(
                Comparator.comparing(TableColumn::tableName).thenComparing(TableColumn::columnName));
        for (PiiEncryptedColumn col : PiiEncryptedColumn.values()) {
            registeredEnc.add(new TableColumn(
                    col.tableName().toLowerCase(Locale.ROOT),
                    col.encColumn().toLowerCase(Locale.ROOT)));
        }
        assertColumnSetsEqual("encrypted (*_enc)", schemaSpec.encryptedColumns(), registeredEnc);

        Set<TableColumn> registeredBidx = new TreeSet<>(
                Comparator.comparing(TableColumn::tableName).thenComparing(TableColumn::columnName));
        for (var entry : BLIND_INDEX_SPECS.entrySet()) {
            registeredBidx.add(new TableColumn(
                    entry.getKey().tableName().toLowerCase(Locale.ROOT),
                    entry.getValue().bidxColumn().toLowerCase(Locale.ROOT)));
        }
        assertColumnSetsEqual("blind-index (*_bidx)", schemaSpec.blindIndexColumns(), registeredBidx);
    }

    private static void assertColumnSetsEqual(
            String label,
            Set<TableColumn> fromMigrations,
            Set<TableColumn> registered) {
        List<String> unregistered = fromMigrations.stream()
                .filter(c -> !registered.contains(c))
                .map(TableColumn::toString)
                .toList();
        if (!unregistered.isEmpty()) {
            throw new IllegalStateException(
                    "Migration schema drift: unregistered " + label + " column(s): "
                            + String.join(", ", unregistered));
        }
        List<String> missingInMigrations = registered.stream()
                .filter(c -> !fromMigrations.contains(c))
                .map(TableColumn::toString)
                .toList();
        if (!missingInMigrations.isEmpty()) {
            throw new IllegalStateException(
                    "Migration schema drift: registered " + label + " column(s) missing from migrations: "
                            + String.join(", ", missingInMigrations));
        }
    }

    private static SchemaCheckResult verifyMysqlV2Schema(Connection conn, MigrationSchemaSpec schemaSpec)
            throws SQLException {
        Set<String> tables = new LinkedHashSet<>();
        try (Statement st = conn.createStatement();
                ResultSet rs = st.executeQuery("SHOW TABLES")) {
            while (rs.next()) {
                tables.add(rs.getString(1).toLowerCase(Locale.ROOT));
            }
        }
        for (String retired : RETIRED_V1_TABLES) {
            if (tables.contains(retired)) {
                throw new IllegalStateException(
                        "Restored database contains retired V1 table (expected mysql-v2): " + retired);
            }
        }
        List<String> missing = new ArrayList<>();
        for (String required : schemaSpec.tables()) {
            if (!tables.contains(required)) {
                missing.add(required);
            }
        }
        if (!missing.isEmpty()) {
            throw new IllegalStateException(
                    "Restored mysql-v2 schema missing required tables: " + String.join(", ", missing));
        }

        String flywayVersion = null;
        if (tables.contains("flyway_schema_history")) {
            try (Statement st = conn.createStatement()) {
                try (ResultSet failed = st.executeQuery(
                        "SELECT COUNT(*) FROM flyway_schema_history WHERE success = 0")) {
                    failed.next();
                    long failedCount = failed.getLong(1);
                    if (failedCount > 0L) {
                        throw new IllegalStateException(
                                "Restored flyway_schema_history contains " + failedCount + " failed migration(s)");
                    }
                }
                try (ResultSet latest = st.executeQuery(
                        "SELECT version FROM flyway_schema_history "
                                + "WHERE success = 1 AND version IS NOT NULL "
                                + "ORDER BY installed_rank DESC LIMIT 1")) {
                    if (!latest.next()) {
                        throw new IllegalStateException(
                                "Restored flyway_schema_history has no successful installed migrations");
                    }
                    flywayVersion = latest.getString(1);
                }
            }
        }
        return new SchemaCheckResult(tables.size(), flywayVersion);
    }

    private static PiiAuditResult auditPiiColumns(Connection conn, CipherResolution crypto) throws SQLException {
        long totalCells = 0L;
        long encryptedCells = 0L;
        long decryptedCells = 0L;
        long unencryptedCells = 0L;
        long staleKeyCells = 0L;

        for (PiiEncryptedColumn col : PiiEncryptedColumn.values()) {
            BlindIndexSpec bidxSpec = BLIND_INDEX_SPECS.get(col);
            boolean checkBidx = bidxSpec != null && crypto.blindIndexHasher() != null;
            String sql = "SELECT " + col.pkColumn() + ", " + col.encColumn()
                    + (checkBidx ? ", " + bidxSpec.bidxColumn() : "")
                    + " FROM " + col.tableName()
                    + " WHERE " + col.encColumn() + " IS NOT NULL"
                    + " ORDER BY " + col.pkColumn() + " ASC";
            try (PreparedStatement ps = conn.prepareStatement(
                    sql, ResultSet.TYPE_FORWARD_ONLY, ResultSet.CONCUR_READ_ONLY)) {
                enableStreamingFetch(ps);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        totalCells++;
                        String pk = rs.getString(1);
                        String storedValue = rs.getString(2);
                        if (pk == null || pk.isBlank()) {
                            throw new IllegalStateException(
                                    "Blank primary key encountered in " + col.tableName());
                        }
                        if (!hasCipherEnvelopePrefix(storedValue)) {
                            unencryptedCells++;
                            if (!crypto.allowPlaintextRead()) {
                                throw new IllegalStateException(
                                        "PII_PLAINTEXT_FORBIDDEN: unencrypted value in "
                                                + col.tableName() + "." + col.encColumn() + " id=" + pk);
                            }
                            continue;
                        }
                        encryptedCells++;
                        if (crypto.fieldCipher() == null) {
                            throw new IllegalStateException(
                                    "Encrypted PII cell encountered without configured PII_KEYS in "
                                            + col.tableName() + "." + col.encColumn());
                        }
                        String plaintext = crypto.fieldCipher().decrypt(
                                col.tableName(), pk, col.encColumn(), storedValue);
                        decryptedCells++;
                        if (crypto.activeKeyIdConfigured() && crypto.fieldCipher().needsRotation(storedValue)) {
                            staleKeyCells++;
                        }
                        if (checkBidx) {
                            String storedBidx = rs.getString(3);
                            String expectedBidx = crypto.blindIndexHasher().hashNullable(bidxSpec.scope(), plaintext);
                            if (!Objects.equals(expectedBidx, storedBidx)) {
                                throw new IllegalStateException(
                                        "Blind index mismatch in " + col.tableName() + "."
                                                + bidxSpec.bidxColumn() + " id=" + pk);
                            }
                        }
                    }
                }
            }
        }

        for (var entry : BLIND_INDEX_SPECS.entrySet()) {
            PiiEncryptedColumn col = entry.getKey();
            BlindIndexSpec bidxSpec = entry.getValue();
            if (!bidxSpec.checkOrphanWhenEncNull()) {
                continue;
            }
            String orphanBidxSql = "SELECT " + col.pkColumn() + " FROM " + col.tableName()
                    + " WHERE " + col.encColumn() + " IS NULL AND " + bidxSpec.bidxColumn() + " IS NOT NULL LIMIT 1";
            try (PreparedStatement ps = conn.prepareStatement(
                    orphanBidxSql, ResultSet.TYPE_FORWARD_ONLY, ResultSet.CONCUR_READ_ONLY);
                    ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    String pk = rs.getString(1);
                    throw new IllegalStateException(
                            "Anomalous " + col.tableName() + " row has " + col.encColumn()
                                    + " IS NULL and " + bidxSpec.bidxColumn() + " IS NOT NULL id=" + pk);
                }
            }
        }

        return new PiiAuditResult(totalCells, encryptedCells, decryptedCells, unencryptedCells, staleKeyCells);
    }

    private static EvidenceCheckResult verifyEvidence(
            Connection conn,
            LocalBlobStore blobStore,
            String storageBackend,
            Long expectedEvidenceCount,
            String expectedCatalogSha256) throws SQLException {
        String sql = "SELECT id, storage_key, size_bytes, LOWER(sha256), purpose, media_type "
                + "FROM evidence ORDER BY id ASC";
        List<EvidenceCatalogRow> catalogRows = new ArrayList<>();
        Set<String> referencedKeys = new LinkedHashSet<>();
        long verifiedBlobs = 0L;

        try (PreparedStatement ps = conn.prepareStatement(
                sql, ResultSet.TYPE_FORWARD_ONLY, ResultSet.CONCUR_READ_ONLY)) {
            enableStreamingFetch(ps);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String id = rs.getString(1);
                    String storageKey = rs.getString(2);
                    long sizeBytes = rs.getLong(3);
                    String sha256 = rs.getString(4);
                    String purpose = rs.getString(5);
                    String mediaType = rs.getString(6);

                    if (id == null || id.isBlank() || mediaType == null || mediaType.isBlank()) {
                        throw new IllegalStateException("Malformed evidence row: blank id or media_type");
                    }
                    if (sizeBytes <= 0L) {
                        throw new IllegalStateException("Invalid evidence size_bytes <= 0 for id=" + id);
                    }
                    if (sha256 == null || !HEX_256_LOWER_OR_UPPER.matcher(sha256).matches()) {
                        throw new IllegalStateException("Invalid evidence sha256 for id=" + id);
                    }
                    String normalizedSha = sha256.toLowerCase(Locale.ROOT);
                    EvidencePurpose.parse(purpose);
                    String validatedKey = validateStorageKey(storageKey);
                    if (!LEGACY_EVIDENCE_FILE_PATTERN.matcher(validatedKey).matches()) {
                        StorageVisibility expectedVisibility = StorageVisibility.forPurposeCode(purpose);
                        StorageVisibility actualVisibility = validatedKey.startsWith(S3ObjectKeyGuard.PUBLIC_PREFIX)
                                ? StorageVisibility.PUBLIC_MEDIA
                                : StorageVisibility.PRIVATE_SENSITIVE;
                        if (expectedVisibility != actualVisibility) {
                            throw new IllegalStateException(
                                    "Evidence storage_key visibility mismatch for id=" + id
                                            + " (purpose=" + purpose
                                            + ", expected=" + expectedVisibility
                                            + ", actual=" + actualVisibility
                                            + ", key=" + validatedKey + ")");
                        }
                    }

                    catalogRows.add(new EvidenceCatalogRow(
                            id, validatedKey, sizeBytes, normalizedSha, purpose, mediaType));
                    referencedKeys.add(validatedKey);

                    if (STORAGE_BACKEND_LOCAL.equals(storageBackend)) {
                        StorageVisibility visibility = validatedKey.startsWith(S3ObjectKeyGuard.PUBLIC_PREFIX)
                                ? StorageVisibility.PUBLIC_MEDIA
                                : StorageVisibility.PRIVATE_SENSITIVE;
                        byte[] raw = blobStore.getObject(visibility, validatedKey);
                        if (raw.length != sizeBytes) {
                            throw new IllegalStateException(
                                    "Restored evidence size mismatch for " + id + " (" + validatedKey + ")");
                        }
                        if (!Crypto.sha256Bytes(raw).equalsIgnoreCase(normalizedSha)) {
                            throw new IllegalStateException(
                                    "Restored evidence SHA-256 mismatch for " + id + " (" + validatedKey + ")");
                        }
                        verifiedBlobs++;
                    }
                }
            }
        }

        catalogRows.sort(Comparator.comparing(EvidenceCatalogRow::id).thenComparing(EvidenceCatalogRow::storageKey));
        String catalogSha256 = canonicalCatalogSha256(catalogRows);

        if (expectedEvidenceCount != null && catalogRows.size() != expectedEvidenceCount) {
            throw new IllegalStateException(
                    "Restored evidence row count (" + catalogRows.size()
                            + ") != expected manifest count (" + expectedEvidenceCount + ")");
        }
        if (expectedCatalogSha256 != null
                && !expectedCatalogSha256.isBlank()
                && !catalogSha256.equalsIgnoreCase(expectedCatalogSha256.strip())) {
            throw new IllegalStateException(
                    "Restored evidence catalog SHA-256 mismatch: expected="
                            + expectedCatalogSha256.strip().toLowerCase(Locale.ROOT)
                            + ", actual=" + catalogSha256);
        }

        return new EvidenceCheckResult(catalogRows.size(), catalogSha256, verifiedBlobs, referencedKeys);
    }

    static String validateStorageKey(String storageKey) {
        if (storageKey == null || storageKey.isBlank() || storageKey.length() > S3ObjectKeyGuard.MAX_KEY_LENGTH) {
            throw new IllegalArgumentException("Invalid or overly long evidence storage key: " + storageKey);
        }
        for (int i = 0; i < storageKey.length(); i++) {
            char ch = storageKey.charAt(i);
            if (ch < 32 || ch == 127 || Character.isWhitespace(ch)) {
                throw new IllegalArgumentException("Control or whitespace char in evidence storage key");
            }
        }
        if (LEGACY_EVIDENCE_FILE_PATTERN.matcher(storageKey).matches()) {
            return storageKey;
        }
        S3ObjectKeyGuard.validateRawKey(storageKey);
        if (!storageKey.startsWith(S3ObjectKeyGuard.PUBLIC_PREFIX)
                && !storageKey.startsWith(S3ObjectKeyGuard.PRIVATE_PREFIX)) {
            throw new IllegalArgumentException(
                    "Evidence storage key must use public/media/, private/sensitive/, or legacy file_<32hex>.bin: "
                            + storageKey);
        }
        int lastSlash = storageKey.lastIndexOf('/');
        String filename = lastSlash >= 0 ? storageKey.substring(lastSlash + 1) : storageKey;
        if (filename.startsWith(".") || !ALLOWED_EVIDENCE_EXT_PATTERN.matcher(filename).matches()) {
            throw new IllegalArgumentException("Unsupported evidence file extension in key: " + storageKey);
        }
        return storageKey;
    }

    static String canonicalCatalogJson(List<EvidenceCatalogRow> rows) {
        List<CanonicalCatalogEntry> canonicalRows = rows.stream()
                .sorted(Comparator.comparing(EvidenceCatalogRow::id).thenComparing(EvidenceCatalogRow::storageKey))
                .map(row -> new CanonicalCatalogEntry(
                        row.id(),
                        row.mediaType(),
                        row.purpose(),
                        row.sha256().toLowerCase(Locale.ROOT),
                        row.sizeBytes(),
                        row.storageKey()))
                .toList();
        try {
            return JSON_MAPPER.writeValueAsString(canonicalRows);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize canonical evidence catalog JSON", ex);
        }
    }

    static String canonicalCatalogSha256(List<EvidenceCatalogRow> rows) {
        return HexFormat.of().formatHex(sha256(canonicalCatalogJson(rows)));
    }

    static EvidenceInventory auditEvidenceDirectory(Path evidenceDir, Set<String> referencedKeys)
            throws IOException {
        if (Files.isSymbolicLink(evidenceDir) || !Files.isDirectory(evidenceDir, LinkOption.NOFOLLOW_LINKS)) {
            throw new IllegalStateException("Expected an offline evidence directory without symlinks");
        }
        List<String> unreferenced = new ArrayList<>();
        List<String> interrupted = new ArrayList<>();
        auditDirectoryRecursive(evidenceDir, evidenceDir, referencedKeys, unreferenced, interrupted);
        unreferenced.sort(String::compareTo);
        interrupted.sort(String::compareTo);
        return new EvidenceInventory(List.copyOf(unreferenced), List.copyOf(interrupted));
    }

    private static void auditDirectoryRecursive(
            Path root,
            Path currentDir,
            Set<String> referencedKeys,
            List<String> unreferenced,
            List<String> interrupted) throws IOException {
        List<Path> children;
        try (var stream = Files.list(currentDir)) {
            children = stream.sorted(Comparator.comparing(p -> p.getFileName().toString())).toList();
        }
        for (Path entry : children) {
            if (Files.isSymbolicLink(entry)) {
                throw new IllegalStateException("Symlink rejected in evidence directory: " + entry);
            }
            if (Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) {
                auditDirectoryRecursive(root, entry, referencedKeys, unreferenced, interrupted);
                continue;
            }
            if (!Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) {
                throw new IllegalStateException("Expected regular evidence file: " + entry);
            }
            String relPosix = root.relativize(entry).toString().replace('\\', '/');
            String name = entry.getFileName().toString();
            if (name.endsWith(".part")) {
                interrupted.add(relPosix);
                continue;
            }
            validateStorageKey(relPosix);
            if (!referencedKeys.contains(relPosix)) {
                unreferenced.add(relPosix);
            }
        }
    }

    private static boolean hasCipherEnvelopePrefix(String storedValue) {
        if (storedValue == null) {
            return false;
        }
        String versionPrefix = FieldCipher.CIPHER_VERSION + ":";
        return storedValue.startsWith(versionPrefix)
                && storedValue.indexOf(':', versionPrefix.length()) >= versionPrefix.length();
    }

    private static void enableStreamingFetch(PreparedStatement ps) throws SQLException {
        try {
            ps.setFetchSize(Integer.MIN_VALUE);
        } catch (SQLFeatureNotSupportedException | UnsupportedOperationException ignored) {
            // Non-MySQL test doubles may not support Connector/J streaming fetch size.
        }
    }

    private static byte[] sha256(String input) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("JVM lacks SHA-256 implementation", ex);
        }
    }

    static String encodeReportJson(VerificationReport report) {
        var map = new LinkedHashMap<String, Object>();
        map.put("status", "VERIFIED");
        map.put("tableCount", report.tableCount());
        map.put("flywaySchemaVersion", report.flywaySchemaVersion());
        map.put("storageBackend", report.storageBackend());
        map.put("sensitiveColumnCount", report.sensitiveColumnCount());
        map.put("totalPiiCells", report.totalPiiCells());
        map.put("encryptedPiiCells", report.encryptedPiiCells());
        map.put("decryptedPiiCells", report.decryptedPiiCells());
        map.put("unencryptedPiiCells", report.unencryptedPiiCells());
        map.put("staleKeyPiiCells", report.staleKeyPiiCells());
        map.put("allowPlaintextRead", report.allowPlaintextRead());
        map.put("activeKeyId", report.activeKeyId());
        map.put("evidenceRowCount", report.evidenceRowCount());
        map.put("evidenceCatalogSha256", report.evidenceCatalogSha256());
        map.put("verifiedEvidenceBlobs", report.verifiedEvidenceBlobs());
        map.put("unreferencedEvidenceFiles", report.unreferencedEvidenceFiles());
        map.put("interruptedEvidenceFiles", report.interruptedEvidenceFiles());
        try {
            return JSON_MAPPER.writeValueAsString(map);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize verification report JSON", ex);
        }
    }

    public static void main(String[] args) throws Exception {
        String jdbcUrl = null;
        String dbUser = null;
        String dbPassword = null;
        Path evidenceDir = null;
        Path migrationsDir = null;
        String storageBackend = System.getenv("STORAGE_BACKEND");
        Long expectedEvidenceCount = null;
        String expectedCatalogSha256 = null;
        for (int flagIndex = 0; flagIndex < args.length; flagIndex += 2) {
            if (flagIndex + 1 >= args.length) {
                throw new IllegalArgumentException("Missing value for flag: " + args[flagIndex]);
            }
            switch (args[flagIndex]) {
                case "--jdbc-url" -> jdbcUrl = args[flagIndex + 1];
                case "--user" -> dbUser = args[flagIndex + 1];
                case "--password-env" -> dbPassword = System.getenv(args[flagIndex + 1]);
                case "--evidence-dir" -> evidenceDir = Path.of(args[flagIndex + 1]);
                case "--migrations-dir" -> migrationsDir = Path.of(args[flagIndex + 1]);
                case "--storage-backend" -> storageBackend = args[flagIndex + 1];
                case "--expected-evidence-count" -> expectedEvidenceCount = Long.parseLong(args[flagIndex + 1]);
                case "--expected-catalog-sha256" -> expectedCatalogSha256 = args[flagIndex + 1];
                default -> throw new IllegalArgumentException("Unknown flag: " + args[flagIndex]);
            }
        }
        if (jdbcUrl == null || dbUser == null) {
            throw new IllegalArgumentException(
                    "Usage: RestoreIntegrityVerifier --jdbc-url <url> --user <user> "
                            + "[--password-env <ENV>] [--storage-backend local|s3] [--evidence-dir <dir>] "
                            + "[--migrations-dir <dir>] "
                            + "[--expected-evidence-count <n>] [--expected-catalog-sha256 <hex>]");
        }
        if (dbPassword == null) {
            dbPassword = "";
        }
        Class.forName("com.mysql.cj.jdbc.Driver");
        VerificationReport report = verify(
                jdbcUrl,
                dbUser,
                dbPassword,
                evidenceDir,
                storageBackend,
                expectedEvidenceCount,
                expectedCatalogSha256,
                migrationsDir,
                System.getenv());
        System.out.println(encodeReportJson(report));
    }
}
