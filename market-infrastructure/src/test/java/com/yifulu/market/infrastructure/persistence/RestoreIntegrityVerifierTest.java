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
import com.yifulu.market.infrastructure.mybatis.pii.PiiEncryptedColumn;
import com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier.EvidenceCatalogRow;
import com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier.MigrationSchemaSpec;
import com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier.TableColumn;
import com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier.VerificationReport;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import com.yifulu.market.types.BusinessException;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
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
            "reconciliation", "command_receipt", "inbox_entry", "audit_log", "scheduler_lease",
            "buyer_address", "buyer_favorite");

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
        queryRows.put("buyer_address", List.<Object[]>of(
                new Object[]{
                        "addr_1",
                        cipher.encrypt("buyer_address", "addr_1", "phone_enc", "13700137000")
                }));
        queryRows.put("user_account", List.<Object[]>of(
                new Object[]{
                        "usr_1",
                        cipher.encrypt("user_account", "usr_1", "phone_enc", "13600136000"),
                        hasher.hash(BlindIndexScope.PHONE, "13600136000")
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

        Connection conn = mockConnection(tablesWithFlyway, 0L, "10", queryRows, catalog);
        VerificationReport report = RestoreIntegrityVerifier.verifyWithConnection(
                conn,
                evidenceDir,
                LocalBlobStore.forReadOnlyVerification(evidenceDir),
                RestoreIntegrityVerifier.STORAGE_BACKEND_LOCAL,
                (long) catalog.size(),
                expectedCatalogSha,
                RestoreIntegrityVerifier.resolveCrypto(env));

        assertEquals(45, report.tableCount());
        assertEquals("10", report.flywaySchemaVersion());
        assertEquals("local", report.storageBackend());
        assertEquals(7, report.sensitiveColumnCount());
        assertEquals(7L, report.totalPiiCells());
        assertEquals(7L, report.encryptedPiiCells());
        assertEquals(7L, report.decryptedPiiCells());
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
        assertTrue(json.contains("\"flywaySchemaVersion\":\"10\""));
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

        assertEquals(44, report.tableCount());
        assertNull(report.flywaySchemaVersion());
        assertEquals("s3", report.storageBackend());
        assertEquals("k1", report.activeKeyId());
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

    @Test
    void rejectsEvidencePurposeVisibilityMismatchBlindIndexMismatchAndOrphanInvoiceBidx() throws Exception {
        Map<String, String> env = Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX,
                "PII_ACTIVE_KEY_ID", "k1",
                "PII_BLIND_INDEX_KEY", BIDX_HEX,
                "PII_ALLOW_PLAINTEXT_READ", "false");
        var crypto = RestoreIntegrityVerifier.resolveCrypto(env);

        // (a) Sensitive purpose in public/media/ and PRODUCT in private/sensitive/
        List<EvidenceCatalogRow> sensitiveInPublic = List.of(
                new EvidenceCatalogRow("ev_pub_leak", "public/media/voucher.png", 128L,
                        "a".repeat(64), "PAYMENT", "image/png"));
        IllegalStateException leakEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), sensitiveInPublic),
                        null, null, "s3", null, null, crypto));
        assertTrue(leakEx.getMessage().contains("visibility mismatch"));

        List<EvidenceCatalogRow> productInPrivate = List.of(
                new EvidenceCatalogRow("ev_priv_prod", "private/sensitive/item.jpg", 128L,
                        "a".repeat(64), "PRODUCT", "image/jpeg"));
        IllegalStateException prodEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), productInPrivate),
                        null, null, "s3", null, null, crypto));
        assertTrue(prodEx.getMessage().contains("visibility mismatch"));

        // (b) phone_bidx and bank_account_bidx blind-index mismatches
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + KEY_1_HEX, "k1");
        BlindIndexHasher hasher = BlindIndexHasher.create(FieldCipher.decodeKeyBytes(BIDX_HEX, "bidx"), cipher);

        Map<String, List<Object[]>> badPhoneBidx = emptyPiiRows();
        badPhoneBidx.put("trade_order", List.<Object[]>of(new Object[]{
                "ord_1",
                cipher.encrypt("trade_order", "ord_1", "phone_enc", "13800138000"),
                hasher.hash(BlindIndexScope.PHONE, "13900139000")
        }));
        IllegalStateException phoneBidxEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, badPhoneBidx, List.of()),
                        null, null, "s3", null, null, crypto));
        assertTrue(phoneBidxEx.getMessage().contains("trade_order.phone_bidx"));

        Map<String, List<Object[]>> badBankBidx = emptyPiiRows();
        badBankBidx.put("invoice_profile", List.<Object[]>of(new Object[]{
                "prof_1",
                cipher.encrypt("invoice_profile", "prof_1", "bank_account_enc", "6222021001001234"),
                "0".repeat(64)
        }));
        IllegalStateException bankBidxEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, badBankBidx, List.of()),
                        null, null, "s3", null, null, crypto));
        assertTrue(bankBidxEx.getMessage().contains("invoice_profile.bank_account_bidx"));

        // (c) Anomalous invoice_profile row: bank_account_enc IS NULL AND bank_account_bidx IS NOT NULL
        Map<String, List<Object[]>> orphanBidxRows = emptyPiiRows();
        orphanBidxRows.put("invoice_profile", List.<Object[]>of(new Object[]{
                "prof_orphan",
                null,
                "a".repeat(64)
        }));
        IllegalStateException orphanEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, orphanBidxRows, List.of()),
                        null, null, "s3", null, null, crypto));
        assertTrue(orphanEx.getMessage().contains("bank_account_enc IS NULL"));
        assertTrue(orphanEx.getMessage().contains("bank_account_bidx IS NOT NULL"));
        assertTrue(orphanEx.getMessage().contains("prof_orphan"));
    }

    @Test
    void rejectsMissingOrCorruptedLocalEvidenceBlobsAndCountMismatch() throws Exception {
        Map<String, String> env = Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX,
                "PII_ALLOW_PLAINTEXT_READ", "false");
        var crypto = RestoreIntegrityVerifier.resolveCrypto(env);

        // (d1) Missing local blob
        Path missingDir = Files.createDirectories(tempDir.resolve("missing-ev"));
        byte[] sampleBytes = "hello-evidence".getBytes(StandardCharsets.UTF_8);
        List<EvidenceCatalogRow> missingCatalog = List.of(
                new EvidenceCatalogRow("ev_missing", "private/sensitive/missing.png",
                        sampleBytes.length, Crypto.sha256Bytes(sampleBytes), "PAYMENT", "image/png"));
        assertThrows(BusinessException.class, () -> RestoreIntegrityVerifier.verifyWithConnection(
                mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), missingCatalog),
                missingDir, LocalBlobStore.forReadOnlyVerification(missingDir),
                RestoreIntegrityVerifier.STORAGE_BACKEND_LOCAL, null, null, crypto));

        // (d2) Size mismatch
        Path sizeDir = Files.createDirectories(tempDir.resolve("size-ev"));
        Files.createDirectories(sizeDir.resolve("private/sensitive"));
        Files.write(sizeDir.resolve("private/sensitive/size.png"), sampleBytes);
        List<EvidenceCatalogRow> sizeCatalog = List.of(
                new EvidenceCatalogRow("ev_size", "private/sensitive/size.png",
                        sampleBytes.length + 10L, Crypto.sha256Bytes(sampleBytes), "PAYMENT", "image/png"));
        IllegalStateException sizeEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), sizeCatalog),
                        sizeDir, LocalBlobStore.forReadOnlyVerification(sizeDir),
                        RestoreIntegrityVerifier.STORAGE_BACKEND_LOCAL, null, null, crypto));
        assertTrue(sizeEx.getMessage().contains("size mismatch"));

        // (d3) SHA-256 mismatch with identical size
        Path shaDir = Files.createDirectories(tempDir.resolve("sha-ev"));
        Files.createDirectories(shaDir.resolve("private/sensitive"));
        Files.write(shaDir.resolve("private/sensitive/sha.png"), sampleBytes);
        List<EvidenceCatalogRow> shaCatalog = List.of(
                new EvidenceCatalogRow("ev_sha", "private/sensitive/sha.png",
                        sampleBytes.length, "0".repeat(64), "PAYMENT", "image/png"));
        IllegalStateException shaEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), shaCatalog),
                        shaDir, LocalBlobStore.forReadOnlyVerification(shaDir),
                        RestoreIntegrityVerifier.STORAGE_BACKEND_LOCAL, null, null, crypto));
        assertTrue(shaEx.getMessage().contains("SHA-256 mismatch"));

        // (d4) expectedEvidenceCount mismatch
        List<EvidenceCatalogRow> validCatalog = List.of(
                new EvidenceCatalogRow("ev_ok", "private/sensitive/sha.png",
                        sampleBytes.length, Crypto.sha256Bytes(sampleBytes), "PAYMENT", "image/png"));
        IllegalStateException countEx = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), validCatalog),
                        shaDir, LocalBlobStore.forReadOnlyVerification(shaDir),
                        RestoreIntegrityVerifier.STORAGE_BACKEND_LOCAL, 2L, null, crypto));
        assertTrue(countEx.getMessage().contains("expected manifest count"));
    }

    @Test
    void handlesNullablePiiPlaintextFlagOmittedMultiKeyActiveIdAndDevBlindIndexDerivation() throws Exception {
        // (e1) Nullable PII cells and PII_ALLOW_PLAINTEXT_READ=true
        FieldCipher cipher = FieldCipher.fromKeyringSpec("k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX, "k1");
        Map<String, List<Object[]>> nullableAndPlaintextRows = emptyPiiRows();
        nullableAndPlaintextRows.put("trade_order", List.<Object[]>of(
                new Object[]{"ord_plain", "13800138000"}));
        nullableAndPlaintextRows.put("shipment", List.<Object[]>of(
                new Object[]{"ship_null", null},
                new Object[]{"ship_enc", cipher.encrypt("shipment", "ship_enc", "pickup_code_enc", "87654321")}));
        nullableAndPlaintextRows.put("invoice_profile", List.<Object[]>of(
                new Object[]{"prof_null", null, null}));
        nullableAndPlaintextRows.put("invoice_request", List.<Object[]>of(
                new Object[]{"req_null", null}));

        // Multi-key PII_KEYS without PII_ACTIVE_KEY_ID must emit null activeKeyId (never guessed)
        Map<String, String> multiKeyPlaintextEnv = Map.of(
                "LIVE_MODE", "false",
                "PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX,
                "PII_ALLOW_PLAINTEXT_READ", "true");
        VerificationReport multiKeyReport = RestoreIntegrityVerifier.verifyWithConnection(
                mockConnection(ALL_42_V2_TABLES, 0L, null, nullableAndPlaintextRows, List.of()),
                null, null, "s3", null, null,
                RestoreIntegrityVerifier.resolveCrypto(multiKeyPlaintextEnv));

        assertTrue(multiKeyReport.allowPlaintextRead());
        assertNull(multiKeyReport.activeKeyId());
        assertEquals(0L, multiKeyReport.staleKeyPiiCells());
        assertEquals(2L, multiKeyReport.totalPiiCells());
        assertEquals(1L, multiKeyReport.encryptedPiiCells());
        assertEquals(1L, multiKeyReport.decryptedPiiCells());
        assertEquals(1L, multiKeyReport.unencryptedPiiCells());

        // (e2) Non-live dev blind-index derivation from PICKUP_SECRET when PII_BLIND_INDEX_KEY is blank
        String pickupSecret = "dev-pickup-secret-at-least-32-characters-long";
        byte[] devAesKey = MessageDigest.getInstance("SHA-256")
                .digest(("yfl-v2-field-aes:" + pickupSecret).getBytes(StandardCharsets.UTF_8));
        byte[] devBidxKey = MessageDigest.getInstance("SHA-256")
                .digest(("yfl-v2-blind-index:" + pickupSecret).getBytes(StandardCharsets.UTF_8));
        FieldCipher devCipher = FieldCipher.fromKeyring(Map.of("dev-derived", devAesKey), "dev-derived");
        BlindIndexHasher devHasher = BlindIndexHasher.create(devBidxKey, devCipher);

        Map<String, List<Object[]>> devRows = emptyPiiRows();
        devRows.put("trade_order", List.<Object[]>of(new Object[]{
                "ord_dev_1",
                devCipher.encrypt("trade_order", "ord_dev_1", "phone_enc", "13800138000"),
                devHasher.hash(BlindIndexScope.PHONE, "13800138000")
        }));
        Map<String, String> devEnv = Map.of(
                "LIVE_MODE", "false",
                "PICKUP_SECRET", pickupSecret,
                "PII_BLIND_INDEX_KEY", "   ");
        VerificationReport devOk = RestoreIntegrityVerifier.verifyWithConnection(
                mockConnection(ALL_42_V2_TABLES, 0L, null, devRows, List.of()),
                null, null, "s3", null, null,
                RestoreIntegrityVerifier.resolveCrypto(devEnv));
        assertEquals("dev-derived", devOk.activeKeyId());
        assertEquals(1L, devOk.decryptedPiiCells());

        Map<String, List<Object[]>> devBadRows = emptyPiiRows();
        devBadRows.put("trade_order", List.<Object[]>of(new Object[]{
                "ord_dev_1",
                devCipher.encrypt("trade_order", "ord_dev_1", "phone_enc", "13800138000"),
                "0".repeat(64)
        }));
        IllegalStateException devBidxMismatch = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, devBadRows, List.of()),
                        null, null, "s3", null, null,
                        RestoreIntegrityVerifier.resolveCrypto(devEnv)));
        assertTrue(devBidxMismatch.getMessage().contains("trade_order.phone_bidx"));
    }

    @Test
    void migrationSchemaMatchesRealV1ToV10AndPiiMetadataWithoutHardcodedTableList() throws Exception {
        MigrationSchemaSpec spec = RestoreIntegrityVerifier.loadDefaultMigrationSchema(Map.of());
        assertEquals(Set.copyOf(ALL_42_V2_TABLES), spec.tables());
        assertEquals(44, spec.tables().size());
        assertEquals("12", spec.latestVersion());
        assertEquals(7, spec.encryptedColumns().size());
        assertEquals(Set.of(
                new TableColumn("user_account", "phone_enc"),
                new TableColumn("trade_order", "phone_enc"),
                new TableColumn("fulfillment_dispatch", "phone_enc"),
                new TableColumn("shipment", "pickup_code_enc"),
                new TableColumn("invoice_profile", "bank_account_enc"),
                new TableColumn("invoice_request", "bank_account_enc"),
                new TableColumn("buyer_address", "phone_enc")), spec.encryptedColumns());
        assertEquals(Set.of(
                new TableColumn("user_account", "phone_bidx"),
                new TableColumn("trade_order", "phone_bidx"),
                new TableColumn("invoice_profile", "bank_account_bidx")), spec.blindIndexColumns());
        assertEquals(PiiEncryptedColumn.values().length, spec.encryptedColumns().size());
        RestoreIntegrityVerifier.verifyPiiMetadataMatchesMigrations(spec);
    }

    @Test
    void dynamicMigrationSchemaDetectsNewFutureTableDropRenameAndNumericVersionOrder() throws Exception {
        Path migDir = copyRealMigrationsToTemp("mig-v13-table");
        Files.writeString(
                migDir.resolve("V13__future_settlement_ledger.sql"),
                """
                        -- Comment mentioning CREATE TABLE ignored_comment_table (id VARCHAR(64));
                        CREATE TABLE IF NOT EXISTS future_settlement_ledger (
                            id VARCHAR(64) NOT NULL PRIMARY KEY COMMENT 'CREATE TABLE fake_quoted (secret_enc VARCHAR(64))',
                            amount_cents BIGINT NOT NULL
                        ) ENGINE=InnoDB;
                        CREATE TEMPORARY TABLE temp_migration_helper (id VARCHAR(64)) ENGINE=InnoDB;
                        """);

        MigrationSchemaSpec v13Spec = RestoreIntegrityVerifier.loadMigrationSchema(migDir);
        assertEquals("13", v13Spec.latestVersion(), "V13 must sort numerically after V12");
        assertTrue(v13Spec.tables().contains("future_settlement_ledger"));
        assertFalse(v13Spec.tables().contains("ignored_comment_table"));
        assertFalse(v13Spec.tables().contains("fake_quoted"));
        assertFalse(v13Spec.tables().contains("temp_migration_helper"));
        assertEquals(45, v13Spec.tables().size());

        Map<String, String> env = Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX,
                "PII_ALLOW_PLAINTEXT_READ", "false");
        var crypto = RestoreIntegrityVerifier.resolveCrypto(env);

        IllegalStateException missingNewTable = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), List.of()),
                        null, null, "s3", null, null, crypto, v13Spec));
        assertTrue(missingNewTable.getMessage().contains("future_settlement_ledger"));

        List<String> tablesWithV13 = new ArrayList<>(ALL_42_V2_TABLES);
        tablesWithV13.add("future_settlement_ledger");
        VerificationReport okReport = RestoreIntegrityVerifier.verifyWithConnection(
                mockConnection(tablesWithV13, 0L, null, emptyPiiRows(), List.of()),
                null, null, "s3", null, null, crypto, v13Spec);
        assertEquals(45, okReport.tableCount());

        // Verify DROP TABLE and RENAME TABLE are applied in version order
        Files.writeString(
                migDir.resolve("V14__drop_and_rename.sql"),
                """
                        RENAME TABLE future_settlement_ledger TO settlement_ledger_v2;
                        DROP TABLE IF EXISTS settlement_ledger_v2;
                        """);
        MigrationSchemaSpec v14Spec = RestoreIntegrityVerifier.loadMigrationSchema(migDir);
        assertEquals("14", v14Spec.latestVersion());
        assertFalse(v14Spec.tables().contains("future_settlement_ledger"));
        assertFalse(v14Spec.tables().contains("settlement_ledger_v2"));
        assertEquals(44, v14Spec.tables().size());
    }

    @Test
    void dynamicMigrationSchemaFailsClosedOnUnregisteredEncOrBlindIndexColumn() throws Exception {
        Map<String, String> env = Map.of(
                "LIVE_MODE", "true",
                "PII_KEYS", "k1:" + KEY_1_HEX,
                "PII_ALLOW_PLAINTEXT_READ", "false");
        var crypto = RestoreIntegrityVerifier.resolveCrypto(env);

        Path encDriftDir = copyRealMigrationsToTemp("mig-enc-drift");
        Files.writeString(
                encDriftDir.resolve("V13__extra_pii.sql"),
                "CREATE TABLE kyc_doc (id VARCHAR(64) PRIMARY KEY, id_card_enc VARCHAR(384) NOT NULL) ENGINE=InnoDB;");
        MigrationSchemaSpec encDriftSpec = RestoreIntegrityVerifier.loadMigrationSchema(encDriftDir);
        IllegalStateException encDrift = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), List.of()),
                        null, null, "s3", null, null, crypto, encDriftSpec));
        assertTrue(encDrift.getMessage().contains("unregistered encrypted (*_enc)"));
        assertTrue(encDrift.getMessage().contains("kyc_doc.id_card_enc"));

        Path bidxDriftDir = copyRealMigrationsToTemp("mig-bidx-drift");
        Files.writeString(
                bidxDriftDir.resolve("V13__extra_bidx.sql"),
                "ALTER TABLE buyer_address ADD COLUMN phone_bidx CHAR(64) NULL;");
        MigrationSchemaSpec bidxDriftSpec = RestoreIntegrityVerifier.loadMigrationSchema(bidxDriftDir);
        IllegalStateException bidxDrift = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verifyWithConnection(
                        mockConnection(ALL_42_V2_TABLES, 0L, null, emptyPiiRows(), List.of()),
                        null, null, "s3", null, null, crypto, bidxDriftSpec));
        assertTrue(bidxDrift.getMessage().contains("unregistered blind-index (*_bidx)"));
        assertTrue(bidxDrift.getMessage().contains("buyer_address.phone_bidx"));
    }

    @Test
    void jsqlParserTracksRenameColumnMultiColumnAddCreateTableLikeAndQuotedComments() throws Exception {
        Path migDir = copyRealMigrationsToTemp("mig-v13-ast-features");
        Files.writeString(
                migDir.resolve("V13__mysql8_ast_edge_cases.sql"),
                """
                        # Hash comment mentioning CREATE TABLE fake_hash_tbl (secret_enc VARCHAR(64));
                        -- Dash comment mentioning ALTER TABLE trade_order DROP COLUMN phone_enc;
                        /* Block comment mentioning
                           CREATE TABLE fake_block_tbl (leak_bidx CHAR(64)); */
                        CREATE TABLE `kyc_vault` (
                            `id` VARCHAR(64) NOT NULL PRIMARY KEY COMMENT 'it\\'s -- # /* */ ''CREATE TABLE fake_str (x_enc INT)'' ok',
                            `id_card_enc` VARCHAR(384) NOT NULL,
                            `id_card_bidx` CHAR(64) NULL
                        ) ENGINE=InnoDB;

                        ALTER TABLE `kyc_vault`
                            ADD (`contact_enc` VARCHAR(384) NULL, `contact_bidx` CHAR(64) NULL),
                            ADD COLUMN (backup_enc VARCHAR(384) NULL);

                        ALTER TABLE `kyc_vault`
                            RENAME COLUMN `id_card_enc` TO `national_id_enc`,
                            RENAME COLUMN `id_card_bidx` TO `national_id_bidx`,
                            CHANGE COLUMN `backup_enc` `backup_plain` VARCHAR(64) NULL,
                            DROP COLUMN `contact_bidx`;

                        ALTER TABLE `kyc_vault`
                            DROP FOREIGN KEY fk_example_ref,
                            DROP FOREIGN KEY `fk_quoted_ref`,
                            DROP FOREIGN KEY (`id`);

                        CREATE TABLE `kyc_vault_archive` LIKE `kyc_vault`;
                        CREATE TABLE `kyc_vault_shadow` (LIKE `kyc_vault`);

                        ALTER TABLE `kyc_vault_shadow` RENAME AS `kyc_vault_shadow_v2`;
                        DROP TEMPORARY TABLE IF EXISTS `kyc_vault`;
                        DROP TABLE IF EXISTS `kyc_vault_shadow_v2`, `nonexistent_table`;
                        """);

        MigrationSchemaSpec spec = RestoreIntegrityVerifier.loadMigrationSchema(migDir);
        assertEquals("13", spec.latestVersion());
        assertEquals(46, spec.tables().size());
        assertTrue(spec.tables().contains("kyc_vault"));
        assertTrue(spec.tables().contains("kyc_vault_archive"));
        assertFalse(spec.tables().contains("kyc_vault_shadow"));
        assertFalse(spec.tables().contains("kyc_vault_shadow_v2"));
        assertFalse(spec.tables().contains("fake_hash_tbl"));
        assertFalse(spec.tables().contains("fake_block_tbl"));
        assertFalse(spec.tables().contains("fake_str"));

        // Verify RENAME COLUMN, multi-column ADD, CHANGE COLUMN to plain, DROP COLUMN, and CREATE TABLE LIKE
        assertTrue(spec.encryptedColumns().contains(new TableColumn("kyc_vault", "national_id_enc")));
        assertTrue(spec.encryptedColumns().contains(new TableColumn("kyc_vault", "contact_enc")));
        assertFalse(spec.encryptedColumns().contains(new TableColumn("kyc_vault", "id_card_enc")));
        assertFalse(spec.encryptedColumns().contains(new TableColumn("kyc_vault", "backup_enc")));
        assertTrue(spec.blindIndexColumns().contains(new TableColumn("kyc_vault", "national_id_bidx")));
        assertFalse(spec.blindIndexColumns().contains(new TableColumn("kyc_vault", "id_card_bidx")));
        assertFalse(spec.blindIndexColumns().contains(new TableColumn("kyc_vault", "contact_bidx")));

        assertTrue(spec.encryptedColumns().contains(new TableColumn("kyc_vault_archive", "national_id_enc")));
        assertTrue(spec.encryptedColumns().contains(new TableColumn("kyc_vault_archive", "contact_enc")));
        assertTrue(spec.blindIndexColumns().contains(new TableColumn("kyc_vault_archive", "national_id_bidx")));
        assertFalse(spec.encryptedColumns().contains(new TableColumn("kyc_vault_shadow_v2", "national_id_enc")));
    }

    @Test
    void jsqlParserFailsClosedOnUnparseableOrInvalidDdl() throws Exception {
        List<String> invalidScripts = List.of(
                "CREATE TABEL broken_table (id VARCHAR(64) PRIMARY KEY);",
                "THIS IS NOT VALID SQL DDL AT ALL;",
                "ALTER TABLE trade_order INVALID GARBAGE CLAUSE;",
                "CREATE TABLE broken_quote (id VARCHAR(64) COMMENT 'unterminated);");

        for (int i = 0; i < invalidScripts.size(); i++) {
            Path migDir = copyRealMigrationsToTemp("mig-invalid-" + i);
            Files.writeString(migDir.resolve("V13__broken.sql"), invalidScripts.get(i));
            IllegalStateException ex = assertThrows(
                    IllegalStateException.class,
                    () -> RestoreIntegrityVerifier.loadMigrationSchema(migDir),
                    "Expected fail-closed IllegalStateException for invalid SQL: " + invalidScripts.get(i));
            assertTrue(
                    ex.getMessage().contains("V13"),
                    "Failure message should identify migration version V13: " + ex.getMessage());
        }
    }

    @Test
    void jacksonCatalogDigestAndReportJsonMatchLegacyByteForByteContract() throws Exception {
        List<EvidenceCatalogRow> unsortedRows = List.of(
                new EvidenceCatalogRow(
                        "ev_2",
                        "private/sensitive/2026/voucher.pdf",
                        4096L,
                        "ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789",
                        "PAYMENT",
                        "application/pdf"),
                new EvidenceCatalogRow(
                        "ev_1",
                        "public/media/2026/item.jpg",
                        1024L,
                        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                        "PRODUCT",
                        "image/jpeg"),
                new EvidenceCatalogRow(
                        "ev_1",
                        "public/media/2026/a_first.jpg",
                        512L,
                        "1111111111111111111111111111111111111111111111111111111111111111",
                        "PRODUCT",
                        "image/jpeg"));

        String expectedCanonicalJson = "["
                + "{\"id\":\"ev_1\",\"mediaType\":\"image/jpeg\",\"purpose\":\"PRODUCT\","
                + "\"sha256\":\"1111111111111111111111111111111111111111111111111111111111111111\","
                + "\"sizeBytes\":512,\"storageKey\":\"public/media/2026/a_first.jpg\"},"
                + "{\"id\":\"ev_1\",\"mediaType\":\"image/jpeg\",\"purpose\":\"PRODUCT\","
                + "\"sha256\":\"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\","
                + "\"sizeBytes\":1024,\"storageKey\":\"public/media/2026/item.jpg\"},"
                + "{\"id\":\"ev_2\",\"mediaType\":\"application/pdf\",\"purpose\":\"PAYMENT\","
                + "\"sha256\":\"abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789\","
                + "\"sizeBytes\":4096,\"storageKey\":\"private/sensitive/2026/voucher.pdf\"}"
                + "]";

        assertEquals(expectedCanonicalJson, RestoreIntegrityVerifier.canonicalCatalogJson(unsortedRows));
        byte[] expectedDigest = MessageDigest.getInstance("SHA-256")
                .digest(expectedCanonicalJson.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder();
        for (byte b : expectedDigest) {
            hex.append(String.format(Locale.ROOT, "%02x", b));
        }
        assertEquals(hex.toString(), RestoreIntegrityVerifier.canonicalCatalogSha256(unsortedRows));

        VerificationReport report = new VerificationReport(
                44,
                null,
                "s3",
                7,
                10L,
                10L,
                10L,
                0L,
                1L,
                false,
                "k2",
                3L,
                hex.toString(),
                0L,
                List.of("private/sensitive/orphan.png"),
                List.of());
        String expectedReportJson = "{"
                + "\"status\":\"VERIFIED\","
                + "\"tableCount\":44,"
                + "\"flywaySchemaVersion\":null,"
                + "\"storageBackend\":\"s3\","
                + "\"sensitiveColumnCount\":7,"
                + "\"totalPiiCells\":10,"
                + "\"encryptedPiiCells\":10,"
                + "\"decryptedPiiCells\":10,"
                + "\"unencryptedPiiCells\":0,"
                + "\"staleKeyPiiCells\":1,"
                + "\"allowPlaintextRead\":false,"
                + "\"activeKeyId\":\"k2\","
                + "\"evidenceRowCount\":3,"
                + "\"evidenceCatalogSha256\":\"" + hex + "\","
                + "\"verifiedEvidenceBlobs\":0,"
                + "\"unreferencedEvidenceFiles\":[\"private/sensitive/orphan.png\"],"
                + "\"interruptedEvidenceFiles\":[]"
                + "}";
        assertEquals(expectedReportJson, RestoreIntegrityVerifier.encodeReportJson(report));

        // Verify <0x20 control characters serialize with lowercase hex escapes (matching Python json.dumps & legacy encoder)
        List<EvidenceCatalogRow> controlCharRows = List.of(
                new EvidenceCatalogRow(
                        "ev_\u001b_ctrl",
                        "public/media/ctrl.jpg",
                        16L,
                        "a".repeat(64),
                        "PRODUCT",
                        "image/jpeg"));
        String controlCatalogJson = RestoreIntegrityVerifier.canonicalCatalogJson(controlCharRows);
        assertTrue(
                controlCatalogJson.contains("\"id\":\"ev_\\u001b_ctrl\""),
                "Expected lowercase \\u001b escape in canonical catalog JSON, got: " + controlCatalogJson);
        assertFalse(controlCatalogJson.contains("\\u001B"));

        VerificationReport controlReport = new VerificationReport(
                44, "12", "s3", 7, 0L, 0L, 0L, 0L, 0L, false, "k\u001b1", 0L, "a".repeat(64), 0L, List.of(), List.of());
        String controlReportJson = RestoreIntegrityVerifier.encodeReportJson(controlReport);
        assertTrue(
                controlReportJson.contains("\"activeKeyId\":\"k\\u001b1\""),
                "Expected lowercase \\u001b escape in report JSON, got: " + controlReportJson);
        assertFalse(controlReportJson.contains("\\u001B"));
    }

    private Path copyRealMigrationsToTemp(String folderName) throws IOException {
        Path source = null;
        for (Path candidate : List.of(
                Path.of("db", "migration-v2"),
                Path.of("..", "db", "migration-v2"))) {
            if (Files.isDirectory(candidate)) {
                source = candidate;
                break;
            }
        }
        assertTrue(source != null, "Expected db/migration-v2 directory to be present");
        Path target = Files.createDirectories(tempDir.resolve(folderName));
        try (var stream = Files.list(source)) {
            for (Path file : stream.filter(p -> p.getFileName().toString().endsWith(".sql")).toList()) {
                Files.copy(file, target.resolve(file.getFileName()));
            }
        }
        return target;
    }

    private static Map<String, List<Object[]>> emptyPiiRows() {
        Map<String, List<Object[]>> rows = new LinkedHashMap<>();
        rows.put("trade_order", List.of());
        rows.put("fulfillment_dispatch", List.of());
        rows.put("shipment", List.of());
        rows.put("invoice_profile", List.of());
        rows.put("invoice_request", List.of());
        rows.put("buyer_address", List.of());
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
        List<String> projectedCols = parseProjectedColumns(sql);
        String table = extractFromTable(sql);
        List<Object[]> matchedRows;
        if ("evidence".equals(table)) {
            List<String> expectedEvidenceCols = List.of(
                    "id", "storage_key", "size_bytes", "lower(sha256)", "purpose", "media_type");
            if (!expectedEvidenceCols.equals(projectedCols)) {
                throw new AssertionError("Unexpected evidence SQL projection: " + projectedCols);
            }
            matchedRows = evidenceRows.stream()
                    .map(r -> new Object[]{
                            r.id(), r.storageKey(), r.sizeBytes(), r.sha256(), r.purpose(), r.mediaType()
                    })
                    .toList();
        } else if ("invoice_profile".equals(table)
                && sql.contains("WHERE bank_account_enc IS NULL AND bank_account_bidx IS NOT NULL")) {
            if (!List.of("id").equals(projectedCols)) {
                throw new AssertionError("Unexpected orphan invoice_profile projection: " + projectedCols);
            }
            matchedRows = piiRows.getOrDefault("invoice_profile", List.of()).stream()
                    .filter(row -> row[1] == null && row.length >= 3 && row[2] != null)
                    .limit(1)
                    .map(row -> new Object[]{row[0]})
                    .toList();
        } else if ("user_account".equals(table)
                && sql.contains("WHERE phone_enc IS NULL AND phone_bidx IS NOT NULL")) {
            if (!List.of("id").equals(projectedCols)) {
                throw new AssertionError("Unexpected orphan user_account projection: " + projectedCols);
            }
            matchedRows = piiRows.getOrDefault("user_account", List.of()).stream()
                    .filter(row -> row[1] == null && row.length >= 3 && row[2] != null)
                    .limit(1)
                    .map(row -> new Object[]{row[0]})
                    .toList();
        } else {
            String expectedEncCol = expectedEncColumn(table);
            String expectedBidxCol = expectedBidxColumn(table);
            validatePiiProjection(table, projectedCols, expectedEncCol, expectedBidxCol, sql);
            List<Object[]> sourceRows = piiRows.getOrDefault(table, List.of());
            List<Object[]> projected = new ArrayList<>();
            for (Object[] row : sourceRows) {
                if (row[1] == null) {
                    continue;
                }
                if (projectedCols.size() == 3) {
                    if (row.length < 3) {
                        throw new AssertionError("Test row missing bidx column for " + table);
                    }
                    projected.add(new Object[]{row[0], row[1], row[2]});
                } else {
                    projected.add(new Object[]{row[0], row[1]});
                }
            }
            matchedRows = projected;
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

    private static List<String> parseProjectedColumns(String sql) {
        String lower = sql.toLowerCase(Locale.ROOT);
        int selectIdx = lower.indexOf("select ");
        int fromIdx = lower.indexOf(" from ");
        if (selectIdx != 0 || fromIdx <= 7) {
            throw new AssertionError("Malformed SQL statement: " + sql);
        }
        String projection = sql.substring(7, fromIdx);
        return Arrays.stream(projection.split(","))
                .map(col -> col.strip().toLowerCase(Locale.ROOT))
                .toList();
    }

    private static String extractFromTable(String sql) {
        String lower = sql.toLowerCase(Locale.ROOT);
        int fromIdx = lower.indexOf(" from ");
        int whereIdx = lower.indexOf(" where ", fromIdx);
        int orderIdx = lower.indexOf(" order by ", fromIdx);
        int endIdx = whereIdx >= 0 ? whereIdx : (orderIdx >= 0 ? orderIdx : sql.length());
        return sql.substring(fromIdx + 6, endIdx).strip().toLowerCase(Locale.ROOT);
    }

    private static String expectedEncColumn(String table) {
        return switch (table) {
            case "user_account", "trade_order", "fulfillment_dispatch", "buyer_address" -> "phone_enc";
            case "shipment" -> "pickup_code_enc";
            case "invoice_profile", "invoice_request" -> "bank_account_enc";
            default -> throw new AssertionError("Unexpected PII table: " + table);
        };
    }

    private static String expectedBidxColumn(String table) {
        return switch (table) {
            case "user_account", "trade_order" -> "phone_bidx";
            case "invoice_profile" -> "bank_account_bidx";
            default -> null;
        };
    }

    private static void validatePiiProjection(
            String table,
            List<String> projectedCols,
            String expectedEncCol,
            String expectedBidxCol,
            String sql) {
        if (!sql.contains("WHERE " + expectedEncCol + " IS NOT NULL")) {
            throw new AssertionError("Missing IS NOT NULL filter on " + expectedEncCol + ": " + sql);
        }
        if (projectedCols.size() == 2) {
            if (!List.of("id", expectedEncCol).equals(projectedCols)) {
                throw new AssertionError("Unexpected PII projection for " + table + ": " + projectedCols);
            }
        } else if (projectedCols.size() == 3 && expectedBidxCol != null) {
            if (!List.of("id", expectedEncCol, expectedBidxCol).equals(projectedCols)) {
                throw new AssertionError("Unexpected PII+bidx projection for " + table + ": " + projectedCols);
            }
        } else {
            throw new AssertionError("Unexpected projection column count for " + table + ": " + projectedCols);
        }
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
