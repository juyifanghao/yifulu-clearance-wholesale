package com.yifulu.market.infrastructure.persistence;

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
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * S03 恢复完整性校验器（mysql-v2 透明关系基线）：仅允许针对临时 {@code *_test} 恢复演练库运行，
 * 复用单条只读 JDBC 连接核验 42 张关系表基线、Flyway 迁移历史、5 个强敏感 PII 加密列全量 AES-256-GCM 解密与
 * AAD 绑定，以及 {@code evidence} 表元数据、目录摘要与本地/S3 证据对象完整性。
 */
public final class RestoreIntegrityVerifier {
    public static final String STORAGE_BACKEND_LOCAL = "local";
    public static final String STORAGE_BACKEND_S3 = "s3";

    private static final String DEV_DERIVED_KEY_ID = "dev-derived";
    private static final Pattern TEST_JDBC_URL_PATTERN = Pattern.compile(
            "^jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?$");
    private static final Pattern LEGACY_EVIDENCE_FILE_PATTERN = Pattern.compile("^file_[0-9a-f]{32}\\.bin$");
    private static final Pattern ALLOWED_EVIDENCE_EXT_PATTERN = Pattern.compile(
            ".*\\.(?:jpg|jpeg|png|webp|pdf|bin)$");
    private static final Pattern HEX_256_LOWER_OR_UPPER = Pattern.compile("^[0-9a-fA-F]{64}$");

    private static final List<String> REQUIRED_V2_TABLES = List.of(
            "user_account",
            "user_session",
            "user_role",
            "merchant",
            "storefront",
            "pickup_point",
            "supplier",
            "supplier_member",
            "category",
            "inventory_item",
            "clearance_lot",
            "clearance_lot_asset",
            "mixed_batch_policy",
            "wholesale_offer",
            "stock_reservation",
            "stock_reservation_line",
            "cart",
            "cart_item",
            "quotation",
            "trade_order",
            "trade_order_line",
            "payment_order",
            "payment_voucher",
            "refund_order",
            "fulfillment_dispatch",
            "fulfillment_dispatch_line",
            "shipment",
            "shipment_line",
            "wechat_shipping_sync",
            "after_sales_case",
            "after_sales_line",
            "invoice_profile",
            "invoice_request",
            "invoice_document",
            "appointment",
            "evidence",
            "review_record",
            "reconciliation",
            "command_receipt",
            "inbox_entry",
            "audit_log",
            "scheduler_lease",
            "buyer_address",
            "buyer_favorite");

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

    record EvidenceInventory(List<String> unreferenced, List<String> interrupted) {}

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
                    crypto);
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
        sharedConn.setReadOnly(true);
        sharedConn.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
        sharedConn.setAutoCommit(false);
        try {
            SchemaCheckResult schema = verifyMysqlV2Schema(sharedConn);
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

    private static SchemaCheckResult verifyMysqlV2Schema(Connection conn) throws SQLException {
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
        for (String required : REQUIRED_V2_TABLES) {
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
            String bidxColumn = switch (col) {
                case ORDER_PHONE -> "phone_bidx";
                case INVOICE_PROFILE_BANK_ACCOUNT -> "bank_account_bidx";
                default -> null;
            };
            boolean checkBidx = bidxColumn != null && crypto.blindIndexHasher() != null;
            String sql = "SELECT " + col.pkColumn() + ", " + col.encColumn()
                    + (checkBidx ? ", " + bidxColumn : "")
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
                            BlindIndexScope scope = col == PiiEncryptedColumn.ORDER_PHONE
                                    ? BlindIndexScope.PHONE
                                    : BlindIndexScope.BANK_ACCOUNT;
                            String expectedBidx = crypto.blindIndexHasher().hashNullable(scope, plaintext);
                            if (!Objects.equals(expectedBidx, storedBidx)) {
                                throw new IllegalStateException(
                                        "Blind index mismatch in " + col.tableName() + "." + bidxColumn + " id=" + pk);
                            }
                        }
                    }
                }
            }
        }

        String orphanBidxSql = "SELECT id FROM invoice_profile "
                + "WHERE bank_account_enc IS NULL AND bank_account_bidx IS NOT NULL LIMIT 1";
        try (PreparedStatement ps = conn.prepareStatement(
                orphanBidxSql, ResultSet.TYPE_FORWARD_ONLY, ResultSet.CONCUR_READ_ONLY);
                ResultSet rs = ps.executeQuery()) {
            if (rs.next()) {
                String pk = rs.getString(1);
                throw new IllegalStateException(
                        "Anomalous invoice_profile row has bank_account_enc IS NULL and bank_account_bidx IS NOT NULL id="
                                + pk);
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

    static String canonicalCatalogSha256(List<EvidenceCatalogRow> rows) {
        List<EvidenceCatalogRow> sorted = new ArrayList<>(rows);
        sorted.sort(Comparator.comparing(EvidenceCatalogRow::id).thenComparing(EvidenceCatalogRow::storageKey));
        var sb = new StringBuilder();
        sb.append('[');
        for (int i = 0; i < sorted.size(); i++) {
            if (i > 0) {
                sb.append(',');
            }
            EvidenceCatalogRow row = sorted.get(i);
            sb.append('{');
            sb.append("\"id\":");
            appendJsonString(sb, row.id());
            sb.append(",\"mediaType\":");
            appendJsonString(sb, row.mediaType());
            sb.append(",\"purpose\":");
            appendJsonString(sb, row.purpose());
            sb.append(",\"sha256\":");
            appendJsonString(sb, row.sha256().toLowerCase(Locale.ROOT));
            sb.append(",\"sizeBytes\":");
            sb.append(row.sizeBytes());
            sb.append(",\"storageKey\":");
            appendJsonString(sb, row.storageKey());
            sb.append('}');
        }
        sb.append(']');
        return HexFormat.of().formatHex(sha256(sb.toString()));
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
        return toJson(map);
    }

    private static String toJson(Object value) {
        var sb = new StringBuilder();
        appendJsonValue(sb, value);
        return sb.toString();
    }

    private static void appendJsonValue(StringBuilder sb, Object value) {
        if (value == null) {
            sb.append("null");
        } else if (value instanceof Boolean || value instanceof Number) {
            sb.append(value);
        } else if (value instanceof String str) {
            appendJsonString(sb, str);
        } else if (value instanceof List<?> list) {
            sb.append('[');
            for (int i = 0; i < list.size(); i++) {
                if (i > 0) {
                    sb.append(',');
                }
                appendJsonValue(sb, list.get(i));
            }
            sb.append(']');
        } else if (value instanceof Map<?, ?> map) {
            sb.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!first) {
                    sb.append(',');
                }
                first = false;
                appendJsonString(sb, String.valueOf(entry.getKey()));
                sb.append(':');
                appendJsonValue(sb, entry.getValue());
            }
            sb.append('}');
        } else {
            appendJsonString(sb, value.toString());
        }
    }

    private static void appendJsonString(StringBuilder sb, String value) {
        sb.append('"');
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            switch (ch) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (ch < 0x20) {
                        sb.append(String.format(Locale.ROOT, "\\u%04x", (int) ch));
                    } else {
                        sb.append(ch);
                    }
                }
            }
        }
        sb.append('"');
    }

    public static void main(String[] args) throws Exception {
        String jdbcUrl = null;
        String dbUser = null;
        String dbPassword = null;
        Path evidenceDir = null;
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
                System.getenv());
        System.out.println(encodeReportJson(report));
    }
}
