package com.yifulu.market.infrastructure.persistence;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.infrastructure.crypto.BlindIndexHasher;
import com.yifulu.market.infrastructure.crypto.BlindIndexScope;
import com.yifulu.market.infrastructure.crypto.FieldCipher;
import com.yifulu.market.infrastructure.crypto.FieldCryptoException;
import com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier.EvidenceCatalogRow;
import com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier.VerificationReport;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class RestoreIntegrityVerifierTest {
    private static final String KEY_1_HEX = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
    private static final String KEY_2_HEX = "ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100";
    private static final String BIDX_HEX = "111122223333444455556666777788889999aaaabbbbccccddddeeeeffff0000";
    private static final String BACKUP_HEX = "abcdef0123456789abcdef01234567890123456789abcdef0123456789abcdef";

    private static final List<String> ALL_42_V2_TABLES = List.of(
            "user_account", "user_session", "user_role", "merchant", "storefront", "pickup_point",
            "supplier", "supplier_member", "category", "inventory_item", "clearance_lot",
            "clearance_lot_asset", "mixed_batch_policy", "wholesale_offer", "stock_reservation",
            "stock_reservation_line", "cart", "cart_item", "quotation", "trade_order",
            "trade_order_line", "payment_order", "payment_voucher", "refund_order",
            "fulfillment_dispatch", "fulfillment_dispatch_line", "shipment", "shipment_line",
            "wechat_shipping_sync", "after_sales_case", "after_sales_line", "invoice_profile",
            "invoice_request", "invoice_document", "appointment", "evidence", "review_record",
            "reconciliation", "command_receipt", "inbox_entry", "audit_log", "scheduler_lease");

    @TempDir
    Path tempDir;

    @Test
    void verifiesFullMysqlV2SchemaPiiDecryptionAndMixedLocalEvidenceLayout() throws Exception {
        Path evidenceDir = Files.createDirectories(tempDir.resolve("private-evidence"));
        byte[] productBytes = "jpeg-product-bytes".getBytes(StandardCharsets.UTF_8);
        byte[] invoiceBytes = "%PDF-1.4\n%invoice\n".getBytes(StandardCharsets.UTF_8);
        byte[] legacyBytes = new byte[]{1, 2, 3, 4, 5};
        byte[] orphanBytes = "orphan-bytes".getBytes(StandardCharsets.UTF_8);

        Files.createDirectories(evidenceDir.resolve("public/media/2026"));
        Files.createDirectories(evidenceDir.resolve("private/sensitive"));
        Files.write(evidenceDir.resolve("public/media/2026/ev_prod_1.jpg"), productBytes);
        Files.write(evidenceDir.resolve("private/sensitive/ev_inv_2.pdf"), invoiceBytes);
        String legacyKey = "file_0123456789abcdef0123456789abcdef.bin";
        Files.write(evidenceDir.resolve(legacyKey), legacyBytes);
        Files.write(evidenceDir.resolve("private/sensitive/unreferenced.png"), orphanBytes);
        Files.write(evidenceDir.resolve("public/media/2026/ev_partial.jpg.part"), new byte[]{9});
        Files.write(evidenceDir.resolve("file_fedcba9876543210fedcba9876543210.part"), new byte[]{8});

        List<EvidenceCatalogRow> catalog = List.of(
                new EvidenceCatalogRow(
                        "ev_1", "public/media/2026/ev_prod_1.jpg", productBytes.length,
                        Crypto.sha256Bytes(productBytes), "PRODUCT", "image/jpeg"),
                new EvidenceCatalogRow(
                        "ev_2", "private/sensitive/ev_inv_2.pdf", invoiceBytes.length,
                        Crypto.sha256Bytes(invoiceBytes), "INVOICE", "application/pdf"),
                new EvidenceCatalogRow(
                        "ev_3", legacyKey, legacyBytes.length,
                        Crypto.sha256Bytes(legacyBytes), "PAYMENT", "application/octet-stream"));
        String expectedCatalogSha = RestoreIntegrityVerifier.canonicalCatalogSha256(catalog);

        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX, "k2");
        FieldCipher legacyWriter = FieldCipher.fromKeyringSpec("k1:" + KEY_1_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(FieldCipher.decodeKeyBytes(BIDX_HEX, "bidx"), cipher);

        Map<String, List<Object[]>> queryRows = new LinkedHashMap<>();
        queryRows.put("trade_order", List.<Object[]>of(
                new Object[]{
                        "ord_1",
                        cipher.encrypt("trade_order", "ord_1", "phone_enc", "13800138000"),
                        hasher.hash(BlindIndexScope.PHONE, "13800138000")
                }));
        queryRows.put("fulfillment_dispatch", List.<Object[]>of(
                new Object[]{
                        "disp_1",
                        legacyWriter.encrypt("fulfillment_dispatch", "disp_1", "phone_enc", "13900139000")
                }));
        queryRows.put("shipment", List.<Object[]>of(
                new Object[]{
                        "ship_1",
                        cipher.encrypt("shipment", "ship_1", "pickup_code_enc", "12345678")
                }));
        queryRows.put("invoice_profile", List.<Object[]>of(
                new Object[]{
                        "prof_1",
                        cipher.encrypt("invoice_profile", "prof_1", "bank_account_enc", "6222021001001234"),
                        hasher.hash(BlindIndexScope.BANK_ACCOUNT, "6222021001001234")
                }));
        queryRows.put("invoice_request", List.<Object[]>of(
                new Object[]{
                        "req_1",
                        cipher.encrypt("invoice_request", "req_1", "bank_account_enc", "6222021001009999")
                }));

        List<String> tablesWithFlyway = new ArrayList<>(ALL_42_V2_TABLES);
        tablesWithFlyway.add("flyway_schema_history");

        Map<String, String> env = Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX,
                "PII_ACTIVE_KEY_ID", "k2",
                "PII_BLIND_INDEX_KEY", BIDX_HEX,
                "PII_ALLOW_PLAINTEXT_READ", "false",
                "BACKUP_ENCRYPTION_KEY", BACKUP_HEX);

        Connection conn = mockConnection(tablesWithFlyway, 0L, "7", queryRows, catalog);
        VerificationReport report = RestoreIntegrityVerifier.verifyWithConnection(
                conn,
                evidenceDir,
                LocalBlobStore.forReadOnlyVerification(evidenceDir),
                RestoreIntegrityVerifier.STORAGE_BACKEND_LOCAL,
                (long) catalog.size(),
                expectedCatalogSha,
                RestoreIntegrityVerifier.resolveCrypto(env));

        assertEquals(43, report.tableCount());
        assertEquals("7", report.flywaySchemaVersion());
        assertEquals("local", report.storageBackend());
        assertEquals(5, report.sensitiveColumnCount());
        assertEquals(5L, report.totalPiiCells());
        assertEquals(5L, report.encryptedPiiCells());
        assertEquals(5L, report.decryptedPiiCells());
        assertEquals(0L, report.unencryptedPiiCells());
        assertEquals(1L, report.staleKeyPiiCells());
        assertFalse(report.allowPlaintextRead());
        assertEquals("k2", report.activeKeyId());
        assertEquals(3L, report.evidenceRowCount());
        assertEquals(expectedCatalogSha, report.evidenceCatalogSha256());
        assertEquals(3L, report.verifiedEvidenceBlobs());
        assertEquals(List.of("private/sensitive/unreferenced.png"), report.unreferencedEvidenceFiles());
        assertEquals(
                List.of("file_fedcba9876543210fedcba9876543210.part", "public/media/2026/ev_partial.jpg.part"),
                report.interruptedEvidenceFiles());

        String json = RestoreIntegrityVerifier.encodeReportJson(report);
        assertTrue(json.contains("\"status\":\"VERIFIED\""));
        assertTrue(json.contains("\"flywaySchemaVersion\":\"7\""));
    }

    @Test
    void verifiesS3ModeUsingCatalogDigestWithoutLocalFiles() throws Exception {
        List<EvidenceCatalogRow> catalog = List.of(
                new EvidenceCatalogRow(
                        "ev_s3_1", "public/media/item.webp", 2048L,
                        "a".repeat(64), "PRODUCT", "image/webp"),
                new EvidenceCatalogRow(
                        "ev_s3_2", "private/sensitive/voucher.png", 4096L,
                        "b".repeat(64), "PAYMENT", "image/png"));
        String expectedSha = RestoreIntegrityVerifier.canonicalCatalogSha256(catalog);

        Map<String, String> env = Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX,
                "PII_ALLOW_PLAINTEXT_READ", "false");
        Connection conn = mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), catalog);

        VerificationReport report = RestoreIntegrityVerifier.verifyWithConnection(
                conn,
                null,
                null,
                RestoreIntegrityVerifier.STORAGE_BACKEND_S3,
                2L,
                expectedSha,
                RestoreIntegrityVerifier.resolveCrypto(env));

        assertEquals(42, report.tableCount());
        assertNull(report.flywaySchemaVersion());
        assertEquals("s3", report.storageBackend());
        assertEquals(2L, report.evidenceRowCount());
        assertEquals(0L, report.verifiedEvidenceBlobs());
        assertEquals(List.of(), report.unreferencedEvidenceFiles());
        assertEquals(List.of(), report.interruptedEvidenceFiles());

        IllegalStateException digestMismatch = assertThrows(
                IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        conn,
                        null,
                        null,
                        RestoreIntegrityVerifier.STORAGE_BACKEND_S3,
                        2L,
                        "f".repeat(64),
                        RestoreIntegrityVerifier.resolveCrypto(env)));
        assertTrue(digestMismatch.getMessage().contains("catalog SHA-256 mismatch"));
    }

    @Test
    void rejectsRetiredTablesMissingTablesFailedFlywayPlaintextAndTamperedCiphertext() throws Exception {
        Map<String, String> env = Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX,
                "PII_ALLOW_PLAINTEXT_READ", "false");
        var crypto = RestoreIntegrityVerifier.resolveCrypto(env);

        List<String> withRetired = new ArrayList<>(ALL_42_V2_TABLES);
        withRetired.add("aggregate_snapshot");
        assertThrows(IllegalStateException.class, () -> RestoreIntegrityVerifier.verifyWithConnection(
                mockConnection(withRetired, 0L, null, emptyPiiRows(), List.of()),
                null, null, "s3", null, null, crypto));

        List<String> missingEvidence = new ArrayList<>(ALL_42_V2_TABLES);
        missingEvidence.remove("evidence");
        assertThrows(IllegalStateException.class, () -> RestoreIntegrityVerifier.verifyWithConnection(
                mockConnection(missingEvidence, 0L, null, emptyPiiRows(), List.of()),
                null, null, "s3", null, null, crypto));

        List<String> withFlyway = new ArrayList<>(ALL_42_V2_TABLES);
        withFlyway.add("flyway_schema_history");
        assertThrows(IllegalStateException.class, () -> RestoreIntegrityVerifier.verifyWithConnection(
                mockConnection(withFlyway, 1L, "7", emptyPiiRows(), List.of()),
                null, null, "s3", null, null, crypto));

        Map<String, List<Object[]>> fakePlaintextRows = emptyPiiRows();
        fakePlaintextRows.put("trade_order", List.<Object[]>of(new Object[]{"ord_1", "V1:k1:13800138000"}));
        IllegalStateException plaintextEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, fakePlaintextRows, List.of()),
                        null, null, "s3", null, null, crypto));
        assertTrue(plaintextEx.getMessage().contains("PII_PLAINTEXT_FORBIDDEN"));

        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + KEY_1_HEX, "k1");
        String wrongRowCiphertext = cipher.encrypt("trade_order", "ord_OTHER", "phone_enc", "13800138000");
        Map<String, List<Object[]>> swappedAadRows = emptyPiiRows();
        swappedAadRows.put("trade_order", List.<Object[]>of(new Object[]{"ord_1", wrongRowCiphertext}));
        assertThrows(FieldCryptoException.class, () -> RestoreIntegrityVerifier.verifyWithConnection(
                mockConnection(ALL_42_V2_TABLES, 0L, null, swappedAadRows, List.of()),
                null, null, "s3", null, null, crypto));
    }

    @Test
    void enforcesTestSchemaGuardKeySeparationAndSymlinkRejection() throws Exception {
        assertThrows(IllegalArgumentException.class, () -> RestoreIntegrityVerifier.verify(
                "jdbc:mysql://127.0.0.1:3306/yifulu_prod",
                "u", "p", tempDir, Map.of()));

        assertThrows(IllegalStateException.class, () -> RestoreIntegrityVerifier.resolveCrypto(Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX,
                "BACKUP_ENCRYPTION_KEY", KEY_1_HEX)));

        assertThrows(IllegalStateException.class, () -> RestoreIntegrityVerifier.resolveCrypto(Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX,
                "PII_BLIND_INDEX_KEY", BACKUP_HEX,
                "BACKUP_ENCRYPTION_KEY", BACKUP_HEX)));

        assertThrows(IllegalArgumentException.class,
                () -> RestoreIntegrityVerifier.validateStorageKey("../etc/passwd"));
        assertThrows(IllegalArgumentException.class,
                () -> RestoreIntegrityVerifier.validateStorageKey("public/media/bad.sh"));
        assertThrows(IllegalArgumentException.class,
                () -> RestoreIntegrityVerifier.validateStorageKey("other/dir/ev_1.jpg"));

        Path evidenceDir = Files.createDirectories(tempDir.resolve("sym-evidence"));
        Path outside = Files.writeString(tempDir.resolve("outside.txt"), "secret");
        Path link = evidenceDir.resolve("public/media/link.jpg");
        Files.createDirectories(link.getParent());
        try {
            Files.createSymbolicLink(link, outside);
            assertThrows(IllegalStateException.class,
                    () -> RestoreIntegrityVerifier.auditEvidenceDirectory(evidenceDir, Set.of()));
        } catch (UnsupportedOperationException | IOException ignored) {
            // Unprivileged Windows environments without SeCreateSymbolicLinkPrivilege may refuse symlink creation.
        }
    }

    private static Map<String, List<Object[]>> emptyPiiRows() {
        Map<String, List<Object[]>> rows = new LinkedHashMap<>();
        rows.put("trade_order", List.of());
        rows.put("fulfillment_dispatch", List.of());
        rows.put("shipment", List.of());
        rows.put("invoice_profile", List.of());
        rows.put("invoice_request", List.of());
        return rows;
    }

    private static Connection mockConnection(
            List<String> tables,
            long failedFlywayCount,
            String flywayVersion,
            Map<String, List<Object[]>> piiRows,
            List<EvidenceCatalogRow> evidenceRows) {
        return (Connection) Proxy.newProxyInstance(
                RestoreIntegrityVerifierTest.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "setReadOnly", "setTransactionIsolation", "setAutoCommit", "rollback", "close" -> null;
                    case "createStatement" -> mockStatement(tables, failedFlywayCount, flywayVersion);
                    case "prepareStatement" -> mockPreparedStatement(
                            (String) args[0], piiRows, evidenceRows);
                    default -> throw new UnsupportedOperationException("Connection." + method.getName());
                });
    }

    private static Statement mockStatement(
            List<String> tables, long failedFlywayCount, String flywayVersion) {
        return (Statement) Proxy.newProxyInstance(
                RestoreIntegrityVerifierTest.class.getClassLoader(),
                new Class<?>[]{Statement.class},
                (proxy, method, args) -> {
                    if ("close".equals(method.getName())) {
                        return null;
                    }
                    if ("executeQuery".equals(method.getName())) {
                        String sql = (String) args[0];
                        if ("SHOW TABLES".equals(sql)) {
                            List<Object[]> rows = tables.stream()
                                    .map(t -> new Object[]{t})
                                    .toList();
                            return mockResultSet(rows);
                        }
                        if (sql.contains("flyway_schema_history WHERE success = 0")) {
                            return mockResultSet(List.<Object[]>of(new Object[]{failedFlywayCount}));
                        }
                        if (sql.contains("flyway_schema_history WHERE success = 1")) {
                            if (flywayVersion == null) {
                                return mockResultSet(List.of());
                            }
                            return mockResultSet(List.<Object[]>of(new Object[]{flywayVersion}));
                        }
                    }
                    throw new UnsupportedOperationException("Statement." + method.getName());
                });
    }

    private static PreparedStatement mockPreparedStatement(
            String sql,
            Map<String, List<Object[]>> piiRows,
            List<EvidenceCatalogRow> evidenceRows) {
        List<Object[]> matchedRows;
        if (sql.contains("FROM evidence")) {
            matchedRows = evidenceRows.stream()
                    .map(r -> new Object[]{
                            r.id(), r.storageKey(), r.sizeBytes(), r.sha256(), r.purpose(), r.mediaType()
                    })
                    .toList();
        } else {
            String table = extractFromTable(sql);
            matchedRows = piiRows.getOrDefault(table, List.of());
        }
        return (PreparedStatement) Proxy.newProxyInstance(
                RestoreIntegrityVerifierTest.class.getClassLoader(),
                new Class<?>[]{PreparedStatement.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "setFetchSize", "close" -> null;
                    case "executeQuery" -> mockResultSet(matchedRows);
                    default -> throw new UnsupportedOperationException("PreparedStatement." + method.getName());
                });
    }

    private static String extractFromTable(String sql) {
        int fromIdx = sql.indexOf(" FROM ");
        int whereIdx = sql.indexOf(" WHERE ", fromIdx);
        return sql.substring(fromIdx + 6, whereIdx).strip();
    }

    private static ResultSet mockResultSet(List<Object[]> rows) {
        final int[] index = {-1};
        return (ResultSet) Proxy.newProxyInstance(
                RestoreIntegrityVerifierTest.class.getClassLoader(),
                new Class<?>[]{ResultSet.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "next" -> {
                        index[0]++;
                        yield index[0] < rows.size();
                    }
                    case "getString" -> {
                        Object val = rows.get(index[0])[((Integer) args[0]) - 1];
                        yield val == null ? null : val.toString();
                    }
                    case "getLong" -> ((Number) rows.get(index[0])[((Integer) args[0]) - 1]).longValue();
                    case "close" -> null;
                    default -> throw new SQLException("Unsupported ResultSet." + method.getName());
                });
    }
}
