package com.yifulu.market;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.adapter.port.BlobPort;
import com.yifulu.market.infrastructure.persistence.RestoreIntegrityVerifier;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.infrastructure.storage.LocalBlobStore;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Records.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.Records.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.api.dto.CheckoutPreviewResponseDTO;
import com.yifulu.market.api.dto.TradeOrderResponseDTO;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.BackupArchiveCipher;
import com.yifulu.market.infrastructure.security.Crypto;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.io.ByteArrayOutputStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * PR #54 (S05 + S03) 真实 MySQL 8 集成验证（随 -Pmysql-it 执行，所有临时 *_test 库在 finally 强制销毁）：
 * 1. JdbcUnitOfWork 敏感聚合全副本 AES-256-GCM 落库（通过 V1 CHECK(JSON_VALID(payload))，SQL 裸表零明文 PII）；
 * 2. AAD 篡改（跨 ID 移植密文）在 MySQL 读取时 fail-closed 抛出 PII_DECRYPTION_FAILED；
 * 3. 存量明文行平滑读取 + POST /api/admin/reencrypt-pii 鉴权/审计 + SQL 过滤已轮换行 + CAS 并发重试与连续冲突告警；
 * 4. mysqldump + 私有证据归档 -> BackupArchiveCipher -> 密钥分离/恶意 SQL 逃逸拦截/多密钥只读恢复演练闭环。
 */
class PiiEncryptionAndBackupIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");
    private static final String KEY_1_HEX = "101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f";
    private static final String KEY_2_HEX = "f0e1d2c3b4a5968778695a4b3c2d1e0f0f1e2d3c4b5a69788796a5b4c3d2e1f0";
    private static final String BACKUP_KEY_HEX = "abcdef0123456789abcdef01234567890123456789abcdef0123456789abcdef";
    private static final String PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    @Test
    void mysqlEnvelopeEncryptionAllCopiesKeyRotationCasAndEncryptedBackupRestore() throws Exception {
        String baseJdbcUrl = System.getenv("MYSQL_TEST_URL");
        String allow = System.getenv("ALLOW_TEST_DATABASE");
        String user = System.getenv("MYSQL_TEST_USER");
        String password = System.getenv("MYSQL_TEST_PASSWORD");
        if (!"true".equals(allow) || baseJdbcUrl == null
                || !baseJdbcUrl.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?")) {
            throw new IllegalArgumentException(
                    "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL pointing to a dedicated *_test database");
        }

        Matcher matcher = JDBC_DB_PATTERN.matcher(baseJdbcUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseJdbcUrl);
        String prefixUrl = matcher.group(1);
        String querySuffix = matcher.group(3) == null ? "" : matcher.group(3);
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String primaryDb = "yifulu_wt54_pii_" + suffix + "_test";
        String restoreDb = "yifulu_rv_" + suffix + "_restore_verify_test";
        String collisionDb = "yifulu_rv_col_" + suffix + "_restore_verify_test";
        String leastPrivUser = "yifulu_rv_u_" + suffix;
        String leastPrivPass = "RvDrill#" + UUID.randomUUID().toString().replace("-", "") + "!9A";
        String overBroadUser = "yifulu_rv_b_" + suffix;
        String overBroadRole = "yifulu_rv_r_" + suffix;
        String primaryJdbcUrl = prefixUrl + primaryDb + querySuffix;

        Path workDir = Files.createTempDirectory("yifulu-wt54-it-");
        Path dataDir = workDir.resolve("data");

        try (Connection admin = DriverManager.getConnection(baseJdbcUrl, user, password)) {
            recreateDatabase(admin, primaryDb);
            try {
                try (HikariDataSource initPool = pool(primaryJdbcUrl, user, password)) {
                    MarketFlywayMigrator.migrate(initPool, DiagnosticLogPort.NOOP, "classpath:db/migration");
                }

                Path mysqlBinDir = resolveMysqlBinDir();
                assertZeroEvidenceBackup(primaryJdbcUrl, user, password, workDir, mysqlBinDir);
                Path emptyEvidenceCopy = workDir.resolve("empty-evidence-copy");
                assertThrows(IllegalStateException.class, () -> RestoreIntegrityVerifier.verify(
                        primaryJdbcUrl, user, password, emptyEvidenceCopy, Map.of()));
                assertFalse(Files.exists(emptyEvidenceCopy));
                Files.createDirectory(emptyEvidenceCopy);
                var emptyInventory = RestoreIntegrityVerifier.verify(primaryJdbcUrl, user, password,
                        emptyEvidenceCopy, Map.of());
                assertEquals(0L, emptyInventory.verifiedEvidenceBlobs());
                verifySnapshotMetadata(primaryJdbcUrl, user, password, emptyEvidenceCopy);
                verifyHistoricalReconciliationAndRotation(primaryJdbcUrl, user, password, emptyEvidenceCopy);
                assertEquals(List.of(), emptyInventory.unreferencedEvidenceFiles());
                assertEquals(List.of(), emptyInventory.interruptedEvidenceFiles());

                String adminLogin = "wt54_admin_" + suffix;
                String adminPass = "Wt54#StrongAdminPass_2026!";
                String sellerLogin = "wt54_seller_" + suffix;
                String buyerLogin = "wt54_buyer_" + suffix;
                String financeLogin = "wt54_finance_" + suffix;
                String reviewerLogin = "wt54_reviewer_" + suffix;
                String userPass = "Wt54#MemberPassw0rd_2026!";

                String buyerId;
                String orderId;
                String quoteId;
                String dispatchId;
                String profileId;
                String invoiceReqId;
                String voucherId;
                String paymentStorageKey;
                byte[] expectedEvidenceBytes = Base64.getDecoder().decode(PNG_BASE64);

                // 1) 使用 k1 密钥环通过真实 RuntimeWiring + ApiRouter 写入全链路业务数据与私有证据
                try (var rt = new RuntimeWiring(runtimeEnv(
                        primaryJdbcUrl, user, password, dataDir,
                        "k1:" + KEY_1_HEX, "k1", adminLogin, adminPass))) {
                    var adminAuth = rt.identity.login(adminLogin, adminPass);
                    var sellerAuth = rt.identity.register(sellerLogin, userPass);
                    var buyerAuth = rt.identity.register(buyerLogin, userPass);
                    buyerId = buyerAuth.userId();
                    var financeAuth = rt.identity.register(financeLogin, userPass);
                    var reviewerAuth = rt.identity.register(reviewerLogin, userPass);

                    invokeCmd(rt, adminAuth.token(), "platform.roles",
                            new ScalarRequests.RoleChange(financeAuth.userId(), Set.of("FINANCE")));
                    invokeCmd(rt, adminAuth.token(), "platform.roles",
                            new ScalarRequests.RoleChange(reviewerAuth.userId(), Set.of("REVIEWER")));

                    Evidence qualEv = invokeCmdAs(rt, sellerAuth.token(), "evidence.upload",
                            new ScalarRequests.EvidenceUpload("image/png", PNG_BASE64, "QUALIFICATION"),
                            Evidence.class);
                    Merchant mer = invokeCmdAs(rt, sellerAuth.token(), "merchant.apply",
                            new ScalarRequests.MerchantApply("宁波密文自营贸易有限公司", qualEv.id(), Set.of("GENERAL")),
                            Merchant.class);
                    invokeCmd(rt, reviewerAuth.token(), "merchant.review",
                            new Commands.MerchantReview(mer.id(), true, "资质核验通过", "payee-wt54-corp", "SELF_OPERATED"));

                    invokeCmd(rt, sellerAuth.token(), "merchant.pickupPointCreate",
                            new ScalarRequests.PickupPointCreate(
                                    mer.id(), "鄞州密文直营店", "宁波市鄞州区天童南路666号直营仓", "0574-88776655", "09:00-18:00"));
                    Supplier sup = invokeCmdAs(rt, sellerAuth.token(), "supplier.create",
                            new ScalarRequests.SupplierCreate(mer.id(), "慈溪代发精密厂", "MYSQL_SUP_林工", "13857409988",
                                    "代发保密协议9911"),
                            Supplier.class);

                    Evidence prodEv = invokeCmdAs(rt, sellerAuth.token(), "evidence.upload",
                            new ScalarRequests.EvidenceUpload("image/png", PNG_BASE64, "PRODUCT"), Evidence.class);
                    WholesaleOffer offer = invokeCmdAs(rt, sellerAuth.token(), "wholesale.create",
                            new Commands.WholesaleCreate(
                                    mer.id(), "spu-mysql-54", "sku-mysql-54", "高强密封周转箱", "GENERAL", "只", 1, 1,
                                    List.of(new WholesaleOffer.Tier(1, 3200)), "", Set.of(DeliveryMethod.SHIP), 200,
                                    "工业级规格说明'; use 380V; DROP DATABASE fake; PREPARE sample; SELECT * FROM other_db.tbl; --",
                                    List.of(prodEv.id()), 50, Map.of(),
                                    "SUPPLIER_DROPSHIP", sup.id(), "CX-SKU-88", 2100L),
                            WholesaleOffer.class);
                    invokeCmd(rt, reviewerAuth.token(), "listing.review",
                            new ScalarRequests.ListingReview(offer.id(), offer.version(), true, "上架通过"));

                    var quote = rt.support.codec.convert(invokeCmd(rt, buyerAuth.token(), "checkout.preview",
                            new Commands.Preview(
                                    List.of(new Commands.Selection(offer.id(), 2, "")),
                                    new Delivery("SHIP", "MYSQL_BUYER_顾炎武", "13612349876",
                                            "嘉兴市南湖区科技城密文路88号A栋"))),
                            CheckoutPreviewResponseDTO.class);
                    quoteId = quote.id();
                    var order = rt.support.codec.convert(invokeCmd(rt, buyerAuth.token(), "order.place",
                            new ScalarRequests.PlaceOrder(quoteId)), TradeOrderResponseDTO.class);
                    orderId = order.id();

                    var supportAuth = rt.identity.register("wt54_support_" + suffix, userPass);
                    invokeCmd(rt, adminAuth.token(), "platform.roles",
                            new ScalarRequests.RoleChange(supportAuth.userId(), Set.of("SUPPORT")));
                    var detail = queryData(rt, supportAuth.token(), "/api/resources/orders/" + orderId, Map.of());
                    var page = queryData(rt, supportAuth.token(), "/api/query",
                            Map.of("view", "orders", "scope", "platform"));
                    var listed = ((List<?>) page.get("items")).stream().map(Map.class::cast)
                            .filter(item -> order.id().equals(item.get("id"))).findFirst().orElseThrow();
                    assertEquals(detail.get("lines"), listed.get("lines"));
                    var line = (Map<?, ?>) ((List<?>) detail.get("lines")).get(0);
                    assertEquals(sup.id(), line.get("supplierId"));
                    assertEquals("CX-SKU-88", line.get("supplierSkuCode"));
                    assertTrue(line.containsKey("supplierCostCents"));
                    assertEquals(null, line.get("supplierCostCents"));
                    assertEquals("136****9876", ((Map<?, ?>) detail.get("delivery")).get("phone"));

                    PaymentOrder payOrder = invokeCmdAs(rt, buyerAuth.token(), "payment.create",
                            new ScalarRequests.PaymentCreate(orderId, "BANK"), PaymentOrder.class);
                    Evidence payEv = invokeCmdAs(rt, buyerAuth.token(), "evidence.upload",
                            new ScalarRequests.EvidenceUpload("image/png", PNG_BASE64, "PAYMENT"), Evidence.class);
                    assertEquals(expectedEvidenceBytes.length, payEv.sizeBytes());
                    paymentStorageKey = rt.support.uow.readOnly(tx -> tx.get(Evidence.class, payEv.id()).storageKey());
                    PaymentVoucher voucher = invokeCmdAs(rt, buyerAuth.token(), "payment.voucher",
                            new ScalarRequests.VoucherSubmit(payOrder.id(), List.of(payEv.id()),
                                    "MYSQL_PAYER_NOTE_招行回单号554433"),
                            PaymentVoucher.class);
                    voucherId = voucher.id();
                    invokeCmd(rt, financeAuth.token(), "payment.verifyBank", new ScalarRequests.BankVerify(
                            voucherId, true, "MYSQL_BANK_REF_CMB_2026112788", payOrder.amountCents(),
                            payOrder.payeeRef(), rt.support.now()));

                    var dispatches = rt.support.uow.readOnly(
                            tx -> tx.query(FulfillmentDispatch.class, Repository.Query.all()));
                    assertEquals(1, dispatches.size());
                    dispatchId = dispatches.get(0).id();

                    invokeCmdAs(rt, sellerAuth.token(), "shipment.create",
                            new ScalarRequests.Ship(orderId, Map.of(order.lines().get(0).lineId(), 2),
                                    "顺丰", "SF_MYSQL_TRACK_7001", "", null, "SF"),
                            Shipment.class);

                    InvoiceProfile profile = invokeCmdAs(rt, buyerAuth.token(), "invoice.profileSave",
                            new ScalarRequests.InvoiceProfileSave(
                                    null, "SPECIAL", "ENTERPRISE", "嘉兴智造采购有限公司", "91330402MA28A7766K",
                                    "ap-mysql@jx-corp.cn", "建设银行嘉兴分行", "33050163800099887766",
                                    "嘉兴市秀洲区昌盛中路512号", "0573-82223344"),
                            InvoiceProfile.class);
                    profileId = profile.id();
                    InvoiceRequest invReq = invokeCmdAs(rt, buyerAuth.token(), "invoice.request",
                            ScalarRequests.InvoiceRequestCreate.fromProfile(orderId, profileId), InvoiceRequest.class);
                    invoiceReqId = invReq.id();
                }

                // 2) 直接用 JDBC 检查 aggregate_snapshot 原始表：JSON_VALID 全部为 1，全部敏感聚合均为 AES-256-GCM 密文且零明文泄露
                List<String> canaries = List.of(
                        "MYSQL_BUYER_顾炎武", "13612349876", "密文路88号A栋",
                        "天童南路666号直营仓", "0574-88776655",
                        "MYSQL_SUP_林工", "13857409988", "代发保密协议9911",
                        "91330402MA28A7766K", "ap-mysql@jx-corp.cn", "33050163800099887766",
                        "昌盛中路512号", "0573-82223344",
                        "MYSQL_PAYER_NOTE_招行回单号554433", "MYSQL_BANK_REF_CMB_2026112788",
                        "SF_MYSQL_TRACK_7001", "payee-wt54-corp");
                Set<String> expectedTypes = Set.of(
                        "TradeOrder", "CheckoutQuote", "FulfillmentDispatch", "Shipment",
                        "InvoiceProfile", "InvoiceRequest", "PaymentVoucher",
                        "Merchant", "Supplier", "PickupPoint", "UserAccount", "ReviewRecord", "CommandReceipt");
                Set<String> encryptedTypesFound = new HashSet<>();

                try (Connection conn = DriverManager.getConnection(primaryJdbcUrl, user, password);
                        Statement st = conn.createStatement();
                        ResultSet rs = st.executeQuery(
                                "SELECT aggregate_type, aggregate_id, JSON_VALID(payload), payload FROM aggregate_snapshot")) {
                    while (rs.next()) {
                        String type = rs.getString(1);
                        assertEquals(1, rs.getInt(3), "payload must satisfy JSON_VALID for " + type);
                        String rawPayload = rs.getString(4);
                        for (String canary : canaries) {
                            assertFalse(rawPayload.contains(canary),
                                    "Plaintext PII leaked in MySQL aggregate_snapshot (" + type + "): " + canary);
                        }
                        if (expectedTypes.contains(type)) {
                            assertTrue(rawPayload.contains("\"_enc\":\"AES-256-GCM\""),
                                    "Expected AES-256-GCM envelope on " + type);
                            assertTrue(rawPayload.contains("\"kid\":\"k1\""),
                                    "Expected active kid=k1 on " + type);
                            encryptedTypesFound.add(type);
                        }
                    }
                }
                assertEquals(expectedTypes, encryptedTypesFound);

                // 3) MySQL AAD 篡改校验 + 存量明文兼容 + CAS 并发旧密钥抢写重试与连续冲突保护 + POST /api/admin/reencrypt-pii
                var codec = new RecordJsonCodec();
                var k1Cipher = AggregateEnvelopeCipher.fromKeyringSpec("k1:" + KEY_1_HEX, "k1", codec);
                var k1K2Cipher = AggregateEnvelopeCipher.fromKeyringSpec(
                        "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX, "k2", codec);

                try (Connection conn = DriverManager.getConnection(primaryJdbcUrl, user, password)) {
                    String orderCipherPayload;
                    try (PreparedStatement ps = conn.prepareStatement(
                            "SELECT payload FROM aggregate_snapshot WHERE aggregate_type='TradeOrder' AND aggregate_id=?")) {
                        ps.setString(1, orderId);
                        try (ResultSet rs = ps.executeQuery()) {
                            assertTrue(rs.next());
                            orderCipherPayload = rs.getString(1);
                        }
                    }
                    try (PreparedStatement ins = conn.prepareStatement(
                            "INSERT INTO aggregate_snapshot(aggregate_type,aggregate_id,owner_id,merchant_id,aggregate_state,version,payload,payload_schema_version) VALUES(?,?,?,?,?,?,?,?)")) {
                        ins.setString(1, "TradeOrder");
                        ins.setString(2, "ord_forged_aad");
                        ins.setString(3, "u_x");
                        ins.setString(4, "m_x");
                        ins.setString(5, "ACTIVE");
                        ins.setLong(6, 0L);
                        ins.setString(7, orderCipherPayload);
                        ins.setInt(8, 2);
                        ins.executeUpdate();
                    }
                    try (var uowK1 = new JdbcUnitOfWork(primaryJdbcUrl, user, password, codec, k1Cipher)) {
                        IllegalStateException aadEx = assertThrows(IllegalStateException.class,
                                () -> uowK1.readOnly(tx -> tx.get(TradeOrder.class, "ord_forged_aad")));
                        assertEquals("PII_DECRYPTION_FAILED", aadEx.getMessage());
                    }
                    try (Statement st = conn.createStatement()) {
                        st.executeUpdate(
                                "DELETE FROM aggregate_snapshot WHERE aggregate_type='TradeOrder' AND aggregate_id='ord_forged_aad'");
                    }

                    // 插入 v2.1 存量明文 JSON 行
                    String legacyPlainPayload = "{\"id\":\"pp_mysql_legacy_1\",\"version\":0,\"merchantId\":\"mer_1\","
                            + "\"name\":\"存量明文自提点\",\"address\":\"温州市鹿城区存量明文街1号\","
                            + "\"contactPhone\":\"13588887777\",\"businessHours\":\"09:00-18:00\","
                            + "\"enabled\":true,\"updatedAt\":\"2026-01-01T00:00:00Z\"}";
                    try (PreparedStatement ins = conn.prepareStatement(
                            "INSERT INTO aggregate_snapshot(aggregate_type,aggregate_id,owner_id,merchant_id,aggregate_state,version,payload,payload_schema_version) VALUES(?,?,?,?,?,?,?,?)")) {
                        ins.setString(1, "PickupPoint");
                        ins.setString(2, "pp_mysql_legacy_1");
                        ins.setString(3, "");
                        ins.setString(4, "mer_1");
                        ins.setString(5, "ACTIVE");
                        ins.setLong(6, 0L);
                        ins.setString(7, legacyPlainPayload);
                        ins.setInt(8, 2);
                        ins.executeUpdate();
                    }
                }

                // 3-pre) P1-04: PII_ALLOW_PLAINTEXT_READ=false 封口门禁核验（MySQL 单查询计数 + 读取阻断 + LIVE_MODE 启动阻断）
                var strictK1K2Cipher = k1K2Cipher.withAllowPlaintextRead(false);
                try (var strictUow = new JdbcUnitOfWork(primaryJdbcUrl, user, password, codec, strictK1K2Cipher)) {
                    var preStatus = strictUow.piiEncryptionStatus();
                    assertEquals(AggregateEnvelopeCipher.SENSITIVE_TYPES.size(), preStatus.sensitiveTypeCount());
                    assertEquals(1L, preStatus.unencryptedCount(), "Must detect 1 legacy plaintext PickupPoint row");
                    assertTrue(preStatus.staleKeyCount() >= 12L, "Must detect stale k1 rows");
                    assertEquals("k2", preStatus.activeKeyId());
                    assertFalse(preStatus.allowPlaintextRead());
                    assertFalse(preStatus.fullyEncrypted());

                    // 非敏感聚合明文允许正常读取，敏感聚合明文必须 fail-closed 抛出 PII_PLAINTEXT_FORBIDDEN
                    assertFalse(strictUow.readOnly(
                            tx -> tx.query(WholesaleOffer.class, Repository.Query.all())).isEmpty());
                    IllegalStateException plainEx = assertThrows(IllegalStateException.class,
                            () -> strictUow.readOnly(tx -> tx.get(PickupPoint.class, "pp_mysql_legacy_1")));
                    assertEquals("PII_PLAINTEXT_FORBIDDEN", plainEx.getMessage());
                }

                // PII_ALLOW_PLAINTEXT_READ=false 时（无论 LIVE_MODE=false 预发演练还是 LIVE_MODE=true 生产），若库中仍存留明文敏感行，RuntimeWiring 启动即阻断
                var strictStagingEnv = runtimeEnv(
                        primaryJdbcUrl, user, password, dataDir,
                        "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX, "k2", "", "");
                strictStagingEnv.put("PII_ALLOW_PLAINTEXT_READ", "false");
                IllegalStateException stagingBootBlockedEx = assertThrows(IllegalStateException.class,
                        () -> new RuntimeWiring(strictStagingEnv).close());
                assertEquals("PII_PLAINTEXT_FORBIDDEN", stagingBootBlockedEx.getMessage());

                var strictLiveEnv = runtimeEnv(
                        primaryJdbcUrl, user, password, dataDir,
                        "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX, "k2", "", "");
                strictLiveEnv.put("LIVE_MODE", "true");
                strictLiveEnv.put("TEST_PAYMENTS_ENABLED", "false");
                strictLiveEnv.put("PII_ALLOW_PLAINTEXT_READ", "false");
                strictLiveEnv.put("FUNDS_APPROVAL_REF", "FIN-APPROVAL-2026-PR58");
                strictLiveEnv.put("CATEGORY_APPROVAL_REF", "CAT-APPROVAL-2026-PR58");
                strictLiveEnv.put("BANK_ACCOUNT_NAME", "浙江易富路自营供应链有限公司");
                strictLiveEnv.put("BANK_OPEN_BRANCH", "招商银行杭州萧山支行");
                strictLiveEnv.put("BANK_ACCOUNT_NO", "5719088899990001");
                IllegalStateException bootBlockedEx = assertThrows(IllegalStateException.class,
                        () -> new RuntimeWiring(strictLiveEnv).close());
                assertEquals("PII_PLAINTEXT_FORBIDDEN", bootBlockedEx.getMessage());

                // 3a) 模拟滚动发布期间旧节点并发以 k1 抢写升版：1 次 CAS 冲突自动重读并成功重加密；连续 3 次冲突抛出 PII_REENCRYPT_CONFLICT
                AtomicInteger injectedConflictsRemaining = new AtomicInteger(3);
                try (var contendedUow = new JdbcUnitOfWork(
                        interceptingUpdateFactory(primaryJdbcUrl, user, password, k1Cipher, codec,
                                injectedConflictsRemaining),
                        codec, k1K2Cipher, null)) {
                    IllegalStateException conflictEx = assertThrows(IllegalStateException.class,
                            () -> contendedUow.reencryptSensitiveAggregates(1));
                    assertEquals("PII_REENCRYPT_CONFLICT", conflictEx.getMessage());
                }
                injectedConflictsRemaining.set(1);
                try (var retryOnceUow = new JdbcUnitOfWork(
                        interceptingUpdateFactory(primaryJdbcUrl, user, password, k1Cipher, codec,
                                injectedConflictsRemaining),
                        codec, k1K2Cipher, null)) {
                    assertEquals(1, retryOnceUow.reencryptSensitiveAggregates(1));
                }

                // 3b) 通过真实 POST /api/admin/reencrypt-pii 端点完成剩余在线轮换，验证 401/403 拦截与 AuditEntry 留痕
                try (var rtRotate = new RuntimeWiring(runtimeEnv(
                        primaryJdbcUrl, user, password, dataDir,
                        "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX, "k2", "", ""))) {
                    assertEquals("13588887777",
                            rtRotate.support.uow.readOnly(
                                    tx -> tx.get(PickupPoint.class, "pp_mysql_legacy_1")).contactPhone());

                    var adminAuth2 = rtRotate.identity.login(adminLogin, adminPass);
                    var buyerAuth2 = rtRotate.identity.login(buyerLogin, userPass);

                    InvoiceProfile updatedProf = invokeCmdAs(rtRotate, buyerAuth2.token(), "invoice.profileSave",
                            new ScalarRequests.InvoiceProfileSave(
                                    profileId, "SPECIAL", "ENTERPRISE", "嘉兴智造采购集团（轮换期并发更新）",
                                    "91330402MA28A7766K", "ap-mysql@jx-corp.cn", "建设银行嘉兴分行",
                                    "33050163800099887766", "嘉兴市秀洲区昌盛中路512号", "0573-82223344"),
                            InvoiceProfile.class);
                    assertEquals(1L, updatedProf.version());

                    assertEquals(401, rtRotate.router.handle(new Request(
                            "GET", "/api/admin/pii-encryption-status", Map.of(), Map.of(),
                            "", "127.0.0.1")).status());
                    assertEquals(403, rtRotate.router.handle(new Request(
                            "GET", "/api/admin/pii-encryption-status", Map.of(),
                            Map.of("authorization", "Bearer " + buyerAuth2.token()),
                            "", "127.0.0.1")).status());
                    Response preStatusRes = rtRotate.router.handle(new Request(
                            "GET", "/api/admin/pii-encryption-status", Map.of(),
                            Map.of("authorization", "Bearer " + adminAuth2.token()),
                            "", "127.0.0.1"));
                    assertEquals(200, preStatusRes.status());
                    @SuppressWarnings("unchecked")
                    Map<String, Object> preStatusData = (Map<String, Object>) ((Map<String, Object>) codec.parse(
                            new String(preStatusRes.body(), StandardCharsets.UTF_8))).get("data");
                    assertEquals(Boolean.FALSE, preStatusData.get("fullyEncrypted"));
                    assertTrue(((Number) preStatusData.get("unencryptedCount")).longValue()
                            + ((Number) preStatusData.get("staleKeyCount")).longValue() >= 12L);

                    assertEquals(401, rtRotate.router.handle(new Request(
                            "POST", "/api/admin/reencrypt-pii", Map.of(), Map.of(),
                            "{\"batchLimit\":5}", "127.0.0.1")).status());
                    assertEquals(403, rtRotate.router.handle(new Request(
                            "POST", "/api/admin/reencrypt-pii", Map.of(),
                            Map.of("authorization", "Bearer " + buyerAuth2.token()),
                            "{\"batchLimit\":5}", "127.0.0.1")).status());

                    int totalReencrypted = 0;
                    while (true) {
                        Response res = rtRotate.router.handle(new Request(
                                "POST", "/api/admin/reencrypt-pii", Map.of("batchLimit", "5"),
                                Map.of("authorization", "Bearer " + adminAuth2.token()),
                                "", "127.0.0.1"));
                        String body = new String(res.body(), StandardCharsets.UTF_8);
                        assertEquals(200, res.status(), body);
                        @SuppressWarnings("unchecked")
                        Map<String, Object> envMap = (Map<String, Object>) codec.parse(body);
                        @SuppressWarnings("unchecked")
                        Map<String, Object> dataMap = (Map<String, Object>) envMap.get("data");
                        assertEquals("k2", dataMap.get("activeKeyId"));
                        assertTrue(dataMap.containsKey("remainingUnencrypted"));
                        assertTrue(dataMap.containsKey("remainingStaleKey"));
                        int n = ((Number) dataMap.get("reencrypted")).intValue();
                        if (n == 0) {
                            assertEquals(0L, ((Number) dataMap.get("remainingUnencrypted")).longValue());
                            assertEquals(0L, ((Number) dataMap.get("remainingStaleKey")).longValue());
                            break;
                        }
                        totalReencrypted += n;
                    }
                    Response postStatusRes = rtRotate.router.handle(new Request(
                            "GET", "/api/admin/pii-encryption-status", Map.of(),
                            Map.of("authorization", "Bearer " + adminAuth2.token()),
                            "", "127.0.0.1"));
                    assertEquals(200, postStatusRes.status());
                    @SuppressWarnings("unchecked")
                    Map<String, Object> postStatusData = (Map<String, Object>) ((Map<String, Object>) codec.parse(
                            new String(postStatusRes.body(), StandardCharsets.UTF_8))).get("data");
                    assertEquals(0L, ((Number) postStatusData.get("unencryptedCount")).longValue());
                    assertEquals(0L, ((Number) postStatusData.get("staleKeyCount")).longValue());
                    assertEquals(Boolean.TRUE, postStatusData.get("fullyEncrypted"));
                    assertTrue(totalReencrypted >= 12, "Expected >=12 rotated rows, got " + totalReencrypted);
                    assertTrue(rtRotate.support.uow.readOnly(
                            tx -> tx.query(AuditEntry.class, Repository.Query.all())).stream()
                            .anyMatch(a -> "ReencryptSensitiveAggregates".equals(a.command())
                                    && "k2".equals(a.targetId())));
                }

                // 迁移完成后以 LIVE_MODE=true + PII_ALLOW_PLAINTEXT_READ=false 严格封口模式正常启动核验
                strictLiveEnv.put("PII_KEYS", "k2:" + KEY_2_HEX);
                strictLiveEnv.put("PII_ACTIVE_KEY_ID", "k2");
                try (var rtStrictLive = new RuntimeWiring(strictLiveEnv)) {
                    assertTrue(rtStrictLive.piiEncryptionStatus().fullyEncrypted());
                    assertFalse(rtStrictLive.piiEncryptionStatus().allowPlaintextRead());
                }

                // 退役 k1，仅凭 k2 验证全部敏感聚合与并发更新版本 100% 完好可读，且库中不再含 kid=k1
                try (Connection conn = DriverManager.getConnection(primaryJdbcUrl, user, password);
                        Statement st = conn.createStatement();
                        ResultSet rs = st.executeQuery("SELECT payload FROM aggregate_snapshot")) {
                    while (rs.next()) {
                        String p = rs.getString(1);
                        assertFalse(p.contains("\"kid\":\"k1\""), "Stale k1 envelope remained after rotation");
                        assertFalse(p.contains("13588887777"), "Legacy plaintext phone remained after rotation");
                    }
                }
                var k2OnlyCipher = AggregateEnvelopeCipher.fromKeyringSpec("k2:" + KEY_2_HEX, "k2", codec);
                try (var uowK2 = new JdbcUnitOfWork(primaryJdbcUrl, user, password, codec, k2OnlyCipher)) {
                    assertEquals("MYSQL_BUYER_顾炎武",
                            uowK2.readOnly(tx -> tx.get(TradeOrder.class, orderId)).delivery().receiver());
                    assertEquals(2100L,
                            uowK2.readOnly(tx -> tx.get(TradeOrder.class, orderId)).lines().get(0).supplierCostCents());
                    assertEquals("13612349876",
                            uowK2.readOnly(tx -> tx.get(CheckoutQuote.class, quoteId)).delivery().phone());
                    assertEquals("MYSQL_BUYER_顾炎武",
                            uowK2.readOnly(tx -> tx.get(FulfillmentDispatch.class, dispatchId)).receiver());
                    var loadedProf = uowK2.readOnly(tx -> tx.get(InvoiceProfile.class, profileId));
                    assertEquals(1L, loadedProf.version());
                    assertEquals("嘉兴智造采购集团（轮换期并发更新）", loadedProf.title());
                    assertEquals("91330402MA28A7766K",
                            uowK2.readOnly(tx -> tx.get(InvoiceRequest.class, invoiceReqId)).taxId());
                    assertEquals("MYSQL_BANK_REF_CMB_2026112788",
                            uowK2.readOnly(tx -> tx.get(PaymentVoucher.class, voucherId)).bankReference());
                    assertEquals("温州市鹿城区存量明文街1号",
                            uowK2.readOnly(tx -> tx.get(PickupPoint.class, "pp_mysql_legacy_1")).address());
                    assertFalse(uowK2.readOnly(tx -> tx.query(CommandReceipt.class, Repository.Query.all())).isEmpty());
                }

                Path evidenceDirectory = dataDir.resolve("private-evidence");
                var offlineEnv = runtimeEnv(primaryJdbcUrl, user, password, dataDir,
                        "k2:" + KEY_2_HEX, "k2", null, null);
                var crash = new ProcessBuilder(ProcessHandle.current().info().command().orElseThrow(),
                        "-cp", System.getProperty("java.class.path"), InterruptedUpload.class.getName(), buyerId);
                crash.environment().putAll(offlineEnv);
                Path crashLog = workDir.resolve("interrupted-upload.log");
                var publisher = crash.redirectErrorStream(true).redirectOutput(crashLog.toFile()).start();
                try {
                    assertTrue(publisher.waitFor(60, java.util.concurrent.TimeUnit.SECONDS));
                    assertEquals(42, publisher.exitValue(), Files.readString(crashLog));
                } finally {
                    if (publisher.isAlive())
                        publisher.destroyForcibly().waitFor();
                }
                String unpublishedKey = Files.readString(workDir.resolve("published-key"));
                String partialKey = "file_00000000000000000000000000000001.part";
                Files.write(evidenceDirectory.resolve(partialKey), new byte[]{1});
                var inventory = RestoreIntegrityVerifier.verify(primaryJdbcUrl, user, password, evidenceDirectory,
                        offlineEnv);
                assertEquals(3L, inventory.verifiedEvidenceBlobs());
                var inventoryReport = (Map<?, ?>) codec.parse(codec.encode(inventory));
                assertEquals(List.of(unpublishedKey), inventoryReport.get("unreferencedEvidenceFiles"));
                assertEquals(List.of(partialKey), inventoryReport.get("interruptedEvidenceFiles"));
                assertTrue(java.util.Arrays.equals(expectedEvidenceBytes,
                        Files.readAllBytes(evidenceDirectory.resolve(unpublishedKey))));
                assertEquals(1L, Files.size(evidenceDirectory.resolve(partialKey)));

                // 4) S03 备份加密、密钥分离阻断、恶意 SQL 逃逸阻断与多密钥只读恢复演练闭环
                {
                    Path repoRoot = resolveRepoRoot();
                    Path encryptedBundle = workDir.resolve("backups/wt54-backup.bundle.zip.enc");
                    String javaCp = System.getProperty("java.class.path");

                    // 4a) backup_market.py 严格拒绝 BACKUP_ENCRYPTION_KEY 与 PII_KEYS 复用同一密钥
                    ProcessBuilder dupKeyPb = new ProcessBuilder(
                            resolvePythonBinary(),
                            repoRoot.resolve("tools/backup_market.py").toString(),
                            "--jdbc-url", primaryJdbcUrl,
                            "--user", user,
                            "--password-env", "MYSQL_TEST_PASSWORD",
                            "--data-dir", dataDir.toString(),
                            "--out", workDir.resolve("backups/rejected.enc").toString(),
                            "--mysql-bin", mysqlBinDir.toString());
                    dupKeyPb.directory(repoRoot.toFile());
                    dupKeyPb.environment().put("MYSQL_TEST_PASSWORD", password == null ? "" : password);
                    dupKeyPb.environment().put("PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX);
                    dupKeyPb.environment().put("BACKUP_ENCRYPTION_KEY", KEY_2_HEX);
                    dupKeyPb.environment().put("JAVA_CLASSPATH", javaCp);
                    Process dupProc = dupKeyPb.start();
                    dupProc.getInputStream().readAllBytes();
                    dupProc.getErrorStream().readAllBytes();
                    assertNotEquals(0, dupProc.waitFor(),
                            "backup_market.py must reject BACKUP_ENCRYPTION_KEY reusing PII_KEYS");

                    // 4a-2) backup_market.py 严格拒绝不存在的 --data-dir 以及库内有 Evidence 但磁盘 0 证据文件的空目录
                    ProcessBuilder missingDirPb = new ProcessBuilder(
                            resolvePythonBinary(),
                            repoRoot.resolve("tools/backup_market.py").toString(),
                            "--jdbc-url", primaryJdbcUrl,
                            "--user", user,
                            "--password-env", "MYSQL_TEST_PASSWORD",
                            "--data-dir", workDir.resolve("non-existent-runtime-data").toString(),
                            "--out", workDir.resolve("backups/rejected-missing-dir.enc").toString(),
                            "--mysql-bin", mysqlBinDir.toString());
                    missingDirPb.directory(repoRoot.toFile());
                    missingDirPb.environment().put("MYSQL_TEST_PASSWORD", password == null ? "" : password);
                    missingDirPb.environment().put("PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX);
                    missingDirPb.environment().put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
                    missingDirPb.environment().put("JAVA_CLASSPATH", javaCp);
                    Process missingDirProc = missingDirPb.start();
                    missingDirProc.getInputStream().readAllBytes();
                    missingDirProc.getErrorStream().readAllBytes();
                    assertNotEquals(0, missingDirProc.waitFor(),
                            "backup_market.py must reject non-existent --data-dir");

                    Path emptyDataDir = workDir.resolve("empty-runtime-data");
                    Files.createDirectories(emptyDataDir.resolve("private-evidence"));
                    ProcessBuilder zeroEvidencePb = new ProcessBuilder(
                            resolvePythonBinary(),
                            repoRoot.resolve("tools/backup_market.py").toString(),
                            "--jdbc-url", primaryJdbcUrl,
                            "--user", user,
                            "--password-env", "MYSQL_TEST_PASSWORD",
                            "--data-dir", emptyDataDir.toString(),
                            "--out", workDir.resolve("backups/rejected-zero-evidence.enc").toString(),
                            "--mysql-bin", mysqlBinDir.toString());
                    zeroEvidencePb.directory(repoRoot.toFile());
                    zeroEvidencePb.environment().put("MYSQL_TEST_PASSWORD", password == null ? "" : password);
                    zeroEvidencePb.environment().put("PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX);
                    zeroEvidencePb.environment().put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
                    zeroEvidencePb.environment().put("JAVA_CLASSPATH", javaCp);
                    Process zeroEvidenceProc = zeroEvidencePb.start();
                    zeroEvidenceProc.getInputStream().readAllBytes();
                    zeroEvidenceProc.getErrorStream().readAllBytes();
                    assertNotEquals(0, zeroEvidenceProc.waitFor(),
                            "backup_market.py must fail when DB has Evidence records but private-evidence blobs are missing");

                    // 4b) 正常使用独立 BACKUP_ENCRYPTION_KEY 生成加密备份包（含字面量 '; use 380V; DROP DATABASE fake;' 商品说明）
                    ProcessBuilder backupPb = backupCommand(primaryJdbcUrl, user, password, dataDir,
                            encryptedBundle, mysqlBinDir);
                    Process bProc = backupPb.start();
                    String bStdout = new String(bProc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                    String bStderr = new String(bProc.getErrorStream().readAllBytes(), StandardCharsets.UTF_8);
                    assertEquals(0, bProc.waitFor(), "backup_market.py failed: " + bStderr + "\n" + bStdout);
                    assertTrue(Files.isRegularFile(encryptedBundle) && Files.size(encryptedBundle) > 64);
                    var backupReport = (Map<?, ?>) codec.parse(bStdout.strip());
                    assertEquals(3L, ((Number) backupReport.get("dbEvidenceCount")).longValue());
                    assertEquals(4L, ((Number) backupReport.get("evidenceBlobCount")).longValue());

                    String rawEncLatin = new String(Files.readAllBytes(encryptedBundle), StandardCharsets.ISO_8859_1);
                    assertFalse(rawEncLatin.contains("CREATE TABLE"));
                    assertFalse(rawEncLatin.contains("aggregate_snapshot"));
                    assertFalse(rawEncLatin.contains("13612349876"));

                    // 4c-0) 创建专用最小权限恢复演练账号，仅授予 `yifulu_rv_%`.* 权限（无 *.* DROP/SUPER/ALL，无源库权限）
                    try (Statement st = admin.createStatement()) {
                        st.execute("DROP USER IF EXISTS '" + leastPrivUser + "'@'%'");
                        st.execute("CREATE USER '" + leastPrivUser + "'@'%' IDENTIFIED BY '" + leastPrivPass + "'");
                        st.execute("GRANT ALL PRIVILEGES ON `yifulu\\_rv\\_%`.* TO '" + leastPrivUser + "'@'%'");
                        st.execute("FLUSH PRIVILEGES");
                    }

                    // 4c) 错误 BACKUP_ENCRYPTION_KEY 拒绝解密
                    assertRestoreRejected(repoRoot, mysqlBinDir, primaryJdbcUrl, leastPrivUser, leastPrivPass,
                            restoreDb, encryptedBundle, KEY_1_HEX, javaCp);

                    // 4d) 构造含跨库切换/建库/条件注释/mysql 客户端转义的恶意 SQL 备份包，验证 restore_verify.py 全部拦截
                    byte[] validBackupKey = BackupArchiveCipher.parseKey(BACKUP_KEY_HEX);
                    List<String> maliciousSqlPayloads = List.of(
                            "CREATE TABLE t(id INT);\nUSE`mysql`;\n",
                            "/*!40000 CREATE DATABASE evil_escape_db */;\n",
                            "SELECT 1; DROP SCHEMA mysql;\n",
                            "\\! echo escaped\n",
                            "SELECT * FROM other_db.aggregate_snapshot;\n",
                            "INSERT INTO `other_db`.`tbl` VALUES (1);\n",
                            "CREATE /* comment_bypass */ DATABASE evil_comment_db;\n",
                            "SET sql_mode='NO_BACKSLASH_ESCAPES';\n",
                            "SELECT 1;\n--\u3000; USE mysql;\n",
                            "SELECT 1;\n--\u00A0; USE mysql;\n",
                            "SET sql_mode = 524288;\n",
                            "/*!40101 SET @@session.sql_mode = 0x80000 */;\n",
                            "SET `sql_mode` = CONCAT('NO_BACKSLASH', '_ESCAPES');\n",
                            "SET sql_mode = 'NO_BACKSLASH_ESCAPES," + "A".repeat(80) + "';\n",
                            "PREPARE s FROM 'USE mysql';\nEXECUTE s;\n");
                    int idx = 0;
                    for (String badSql : maliciousSqlPayloads) {
                        Path forgedEnc = buildForgedEncryptedBundle(
                                workDir.resolve("forged-sql-" + (idx++) + ".enc"), badSql, emptyGzipTarBytes(),
                                validBackupKey, codec);
                        assertRestoreRejected(repoRoot, mysqlBinDir, primaryJdbcUrl, leastPrivUser, leastPrivPass,
                                restoreDb, forgedEnc, BACKUP_KEY_HEX, javaCp);
                    }
                    // 4d-2) 构造含未在 manifest.evidenceFiles 登记的额外 tar 条目，验证集合相等门禁拒绝
                    Path forgedExtraBlobEnc = buildForgedEncryptedBundle(
                            workDir.resolve("forged-unlisted-blob.enc"),
                            "SELECT 1;\n",
                            singleMemberGzipTarBytes("file_0123456789abcdef0123456789abcdef.bin",
                                    new byte[]{1, 2, 3, 4}),
                            validBackupKey,
                            codec);
                    assertRestoreRejected(repoRoot, mysqlBinDir, primaryJdbcUrl, leastPrivUser, leastPrivPass,
                            restoreDb, forgedExtraBlobEnc, BACKUP_KEY_HEX, javaCp);

                    // 4d-3) P1-03 严格环境隔离：即使环境里存在生产 JDBC_URL / DB_USER / DB_PASSWORD，未传 RESTORE_VERIFY_* 也必须拒绝
                    ProcessBuilder fallbackProbePb = new ProcessBuilder(
                            resolvePythonBinary(),
                            repoRoot.resolve("tools/restore_verify.py").toString(),
                            "--backup", encryptedBundle.toString(),
                            "--temp-schema", restoreDb,
                            "--mysql-bin", mysqlBinDir.toString());
                    fallbackProbePb.directory(repoRoot.toFile());
                    var fbEnv = fallbackProbePb.environment();
                    fbEnv.remove("RESTORE_VERIFY_JDBC_URL");
                    fbEnv.remove("RESTORE_VERIFY_HOST");
                    fbEnv.remove("RESTORE_VERIFY_USER");
                    fbEnv.remove("RESTORE_VERIFY_PASSWORD");
                    fbEnv.put("JDBC_URL", primaryJdbcUrl);
                    fbEnv.put("DB_USER", user);
                    fbEnv.put("DB_PASSWORD", password == null ? "" : password);
                    fbEnv.put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
                    fbEnv.put("JAVA_CLASSPATH", javaCp);
                    Process fbProc = fallbackProbePb.start();
                    fbProc.getInputStream().readAllBytes();
                    fbProc.getErrorStream().readAllBytes();
                    assertNotEquals(0, fbProc.waitFor(),
                            "restore_verify.py must never fall back to production JDBC_URL/DB_USER/DB_PASSWORD");

                    // 4d-4) P1-03 最小权限账号门禁：未显式传 --allow-privileged-test-user 时，高权限账号 (root) 必须被拒绝
                    ProcessBuilder rootRejectPb = new ProcessBuilder(
                            resolvePythonBinary(),
                            repoRoot.resolve("tools/restore_verify.py").toString(),
                            "--backup", encryptedBundle.toString(),
                            "--restore-jdbc-url", primaryJdbcUrl,
                            "--restore-user", user,
                            "--password-env", "RESTORE_VERIFY_PASSWORD",
                            "--temp-schema", restoreDb,
                            "--mysql-bin", mysqlBinDir.toString());
                    rootRejectPb.directory(repoRoot.toFile());
                    var rrEnv = rootRejectPb.environment();
                    rrEnv.put("RESTORE_VERIFY_PASSWORD", password == null ? "" : password);
                    rrEnv.put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
                    rrEnv.put("PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX);
                    rrEnv.put("JAVA_CLASSPATH", javaCp);
                    Process rrProc = rootRejectPb.start();
                    String rrOut = new String(rrProc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                    String rrErr = new String(rrProc.getErrorStream().readAllBytes(), StandardCharsets.UTF_8);
                    assertNotEquals(0, rrProc.waitFor(),
                            "restore_verify.py must reject privileged MySQL user when --allow-privileged-test-user is omitted: "
                                    + rrOut + "\n" + rrErr);

                    // 4d-4b) P0-1 严格白名单门禁：拒绝越界非 `yifulu_rv_` 库授权及 MySQL 8 Role 授权
                    try (Statement st = admin.createStatement()) {
                        st.execute("DROP USER IF EXISTS '" + overBroadUser + "'@'%'");
                        st.execute("DROP ROLE IF EXISTS '" + overBroadRole + "'");
                        st.execute("CREATE USER '" + overBroadUser + "'@'%' IDENTIFIED BY '" + leastPrivPass + "'");
                        st.execute("GRANT ALL PRIVILEGES ON `yifulu\\_rv\\_%`.* TO '" + overBroadUser + "'@'%'");
                        st.execute("GRANT SELECT ON `yifulu_other_%`.* TO '" + overBroadUser + "'@'%'");
                        st.execute("FLUSH PRIVILEGES");
                    }
                    assertRestoreRejected(repoRoot, mysqlBinDir, primaryJdbcUrl, overBroadUser, leastPrivPass,
                            restoreDb, encryptedBundle, BACKUP_KEY_HEX, javaCp);

                    try (Statement st = admin.createStatement()) {
                        st.execute("REVOKE ALL PRIVILEGES ON `yifulu_other_%`.* FROM '" + overBroadUser + "'@'%'");
                        st.execute("CREATE ROLE '" + overBroadRole + "'");
                        st.execute("GRANT '" + overBroadRole + "' TO '" + overBroadUser + "'@'%'");
                        st.execute("SET DEFAULT ROLE ALL TO '" + overBroadUser + "'@'%'");
                        st.execute("FLUSH PRIVILEGES");
                    }
                    assertRestoreRejected(repoRoot, mysqlBinDir, primaryJdbcUrl, overBroadUser, leastPrivPass,
                            restoreDb, encryptedBundle, BACKUP_KEY_HEX, javaCp);

                    // 4d-5) P1-03 既有数据库冲突拒写与 finally 禁删保护：
                    // 预先创建 collisionDb 并写入哨兵表，即使最小权限账号对 yifulu_rv_%.* 拥有权限，也绝不可删库或覆盖！
                    recreateDatabase(admin, collisionDb);
                    try (Statement st = admin.createStatement()) {
                        st.execute("CREATE TABLE `" + collisionDb + "`.sentinel_do_not_drop (id INT PRIMARY KEY)");
                        st.execute("INSERT INTO `" + collisionDb + "`.sentinel_do_not_drop(id) VALUES (424242)");
                    }
                    ProcessBuilder collisionPb = new ProcessBuilder(
                            resolvePythonBinary(),
                            repoRoot.resolve("tools/restore_verify.py").toString(),
                            "--backup", encryptedBundle.toString(),
                            "--restore-jdbc-url", primaryJdbcUrl,
                            "--restore-user", leastPrivUser,
                            "--password-env", "RESTORE_VERIFY_PASSWORD",
                            "--temp-schema", collisionDb,
                            "--mysql-bin", mysqlBinDir.toString());
                    collisionPb.directory(repoRoot.toFile());
                    var colEnv = collisionPb.environment();
                    colEnv.put("RESTORE_VERIFY_PASSWORD", leastPrivPass);
                    colEnv.put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
                    colEnv.put("PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX);
                    colEnv.put("JAVA_CLASSPATH", javaCp);
                    Process colProc = collisionPb.start();
                    colProc.getInputStream().readAllBytes();
                    colProc.getErrorStream().readAllBytes();
                    assertNotEquals(0, colProc.waitFor(),
                            "restore_verify.py must fail non-zero when --temp-schema already exists");
                    try (Statement st = admin.createStatement();
                            ResultSet rs = st.executeQuery(
                                    "SELECT id FROM `" + collisionDb + "`.sentinel_do_not_drop")) {
                        assertTrue(rs.next(), "Pre-existing database sentinel row must survive restore collision");
                        assertEquals(424242, rs.getInt(1));
                    }

                    // 4e-pre) RestoreIntegrityVerifier 在 PII_KEYS 配置且 PII_ALLOW_PLAINTEXT_READ=false 时必须拦截含未加密明文敏感行的归档
                    String unencryptedSensitiveDump = "CREATE TABLE `aggregate_snapshot` ("
                            + "`aggregate_type` varchar(80) NOT NULL,"
                            + "`aggregate_id` varchar(100) NOT NULL,"
                            + "`owner_id` varchar(100) NOT NULL DEFAULT '',"
                            + "`merchant_id` varchar(100) NOT NULL DEFAULT '',"
                            + "`aggregate_state` varchar(80) NOT NULL DEFAULT '',"
                            + "`version` bigint NOT NULL,"
                            + "`payload` longtext NOT NULL,"
                            + "`payload_schema_version` int NOT NULL DEFAULT 1,"
                            + "PRIMARY KEY (`aggregate_type`,`aggregate_id`)"
                            + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;\n"
                            + "INSERT INTO `aggregate_snapshot` VALUES ('PickupPoint','pp_plain_leak','','mer_1','ACTIVE',0,"
                            + "'{\"id\":\"pp_plain_leak\",\"version\":0,\"merchantId\":\"mer_1\",\"name\":\"明文点; use 380V\","
                            + "\"address\":\"明文路1号\",\"contactPhone\":\"13500001111\",\"businessHours\":\"09:00-18:00\","
                            + "\"enabled\":true,\"updatedAt\":\"2026-01-01T00:00:00Z\"}',2);\n";
                    Path forgedPlainPiiEnc = buildForgedEncryptedBundle(
                            workDir.resolve("forged-plain-pii.enc"),
                            unencryptedSensitiveDump,
                            emptyGzipTarBytes(),
                            validBackupKey,
                            codec);
                    ProcessBuilder plainRejectPb = new ProcessBuilder(
                            resolvePythonBinary(),
                            repoRoot.resolve("tools/restore_verify.py").toString(),
                            "--backup", forgedPlainPiiEnc.toString(),
                            "--restore-jdbc-url", primaryJdbcUrl,
                            "--restore-user", leastPrivUser,
                            "--password-env", "RESTORE_VERIFY_PASSWORD",
                            "--temp-schema", restoreDb,
                            "--mysql-bin", mysqlBinDir.toString());
                    plainRejectPb.directory(repoRoot.toFile());
                    var prEnv = plainRejectPb.environment();
                    prEnv.put("RESTORE_VERIFY_PASSWORD", leastPrivPass);
                    prEnv.remove("JDBC_URL");
                    prEnv.remove("DB_USER");
                    prEnv.remove("DB_PASSWORD");
                    prEnv.put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
                    prEnv.put("PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX);
                    prEnv.put("PII_ALLOW_PLAINTEXT_READ", "false");
                    prEnv.put("JAVA_CLASSPATH", javaCp);
                    Process prProc = plainRejectPb.start();
                    prProc.getInputStream().readAllBytes();
                    prProc.getErrorStream().readAllBytes();
                    assertNotEquals(0, prProc.waitFor(),
                            "restore_verify.py must reject unencrypted sensitive rows when PII_ALLOW_PLAINTEXT_READ=false");

                    // 4e) 使用专用最小权限账号（不加 --allow-privileged-test-user）+ 多密钥 PII_KEYS + PII_ALLOW_PLAINTEXT_READ=false 完成恢复演练闭环
                    ProcessBuilder restorePb = new ProcessBuilder(
                            resolvePythonBinary(),
                            repoRoot.resolve("tools/restore_verify.py").toString(),
                            "--backup", encryptedBundle.toString(),
                            "--restore-jdbc-url", primaryJdbcUrl,
                            "--restore-user", leastPrivUser,
                            "--password-env", "RESTORE_VERIFY_PASSWORD",
                            "--temp-schema", restoreDb,
                            "--mysql-bin", mysqlBinDir.toString());
                    restorePb.directory(repoRoot.toFile());
                    var rEnv = restorePb.environment();
                    rEnv.put("RESTORE_VERIFY_PASSWORD", leastPrivPass);
                    rEnv.remove("JDBC_URL");
                    rEnv.remove("DB_USER");
                    rEnv.remove("DB_PASSWORD");
                    rEnv.put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
                    rEnv.put("PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX);
                    rEnv.remove("PII_ACTIVE_KEY_ID");
                    rEnv.put("PII_ALLOW_PLAINTEXT_READ", "false");
                    rEnv.put("LIVE_MODE", "false");
                    rEnv.put("PICKUP_SECRET", "wt54-it-pickup-secret-not-for-prod-0123456789abcdef");
                    rEnv.put("JAVA_CLASSPATH", javaCp);
                    Process rProc = restorePb.start();
                    String rStdout = new String(rProc.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
                    String rStderr = new String(rProc.getErrorStream().readAllBytes(), StandardCharsets.UTF_8);
                    assertEquals(0, rProc.waitFor(), "restore_verify.py failed: " + rStderr + "\n" + rStdout);
                    @SuppressWarnings("unchecked")
                    Map<String, Object> restoreReport = (Map<String, Object>) codec.parse(rStdout.strip());
                    assertEquals("RESTORE_VERIFIED", restoreReport.get("status"), rStdout);
                    assertEquals(Boolean.TRUE, restoreReport.get("manifestChecksumsVerified"), rStdout);
                    assertEquals(3L, ((Number) restoreReport.get("verifiedEvidenceBlobs")).longValue(), rStdout);
                    assertEquals(List.of(unpublishedKey), restoreReport.get("unreferencedEvidenceFiles"), rStdout);
                    assertEquals(List.of(), restoreReport.get("interruptedEvidenceFiles"), rStdout);
                    assertTrue(((Number) restoreReport.get("encryptedRows")).longValue() >= 14L, rStdout);
                    assertEquals(
                            ((Number) restoreReport.get("totalSnapshotRows")).longValue(),
                            ((Number) restoreReport.get("decodedAggregates")).longValue(),
                            rStdout);

                    try (PreparedStatement ps = admin.prepareStatement(
                            "SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?")) {
                        ps.setString(1, restoreDb);
                        try (ResultSet rs = ps.executeQuery()) {
                            assertTrue(rs.next());
                            assertEquals(0, rs.getInt(1), "restore_verify.py must drop temporary schema in finally");
                        }
                    }
                    Path badData = Files.createDirectory(workDir.resolve("mismatched-data"));
                    Path badFiles = Files.createDirectory(badData.resolve("private-evidence"));
                    try (var entries = Files.newDirectoryStream(evidenceDirectory, "*.bin")) {
                        for (Path entry : entries) {
                            if (!entry.getFileName().toString().equals(paymentStorageKey))
                                Files.copy(entry, badFiles.resolve(entry.getFileName()));
                        }
                    }
                    byte[] wrongBytes = expectedEvidenceBytes.clone();
                    assertTrue(Files.isRegularFile(badFiles.resolve(unpublishedKey)));
                    try (var entries = Files.list(badFiles)) {
                        assertEquals(3L, entries.count());
                    }
                    wrongBytes[0] ^= 1;
                    Path rejected = workDir.resolve("rejected-evidence.enc");
                    org.junit.jupiter.api.Assertions.assertAll(
                            () -> assertBackupMismatch(primaryJdbcUrl, user, password, badData, rejected, mysqlBinDir,
                                    "Missing archived Evidence", paymentStorageKey),
                            () -> {
                                Files.write(badFiles.resolve(paymentStorageKey), wrongBytes);
                                assertBackupMismatch(primaryJdbcUrl, user, password, badData,
                                        workDir.resolve("rejected-hash.enc"), mysqlBinDir,
                                        "Evidence SHA-256 mismatch", paymentStorageKey);
                            },
                            () -> {
                                Files.write(badFiles.resolve(paymentStorageKey), new byte[]{1});
                                assertBackupMismatch(primaryJdbcUrl, user, password, badData,
                                        workDir.resolve("rejected-size.enc"), mysqlBinDir,
                                        "Evidence size mismatch", paymentStorageKey);
                            });
                }
            } finally {
                try (Statement st = admin.createStatement()) {
                    st.execute("DROP USER IF EXISTS '" + overBroadUser + "'@'%'");
                    st.execute("DROP ROLE IF EXISTS '" + overBroadRole + "'");
                    st.execute("DROP USER IF EXISTS '" + leastPrivUser + "'@'%'");
                } catch (Exception ignored) {
                }
                dropDatabaseQuietly(admin, collisionDb);
                dropDatabaseQuietly(admin, restoreDb);
                dropDatabaseQuietly(admin, primaryDb);
            }
        } finally {
            try (var walk = Files.walk(workDir)) {
                walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                    try {
                        Files.deleteIfExists(p);
                    } catch (Exception ignored) {
                    }
                });
            } catch (Exception ignored) {
            }
        }
    }

    /**
     * 在 reencryptSensitiveAggregates 执行 UPDATE 前模拟旧版本实例并发抢写（升版但仍写 k1 密文），
     * 用于精确验证 CAS 重读重试与超过 3 次冲突时的 fail-closed 行为。
     */
    private static JdbcUnitOfWork.ConnectionFactory interceptingUpdateFactory(
            String jdbcUrl,
            String user,
            String password,
            AggregateEnvelopeCipher oldKeyCipher,
            RecordJsonCodec codec,
            AtomicInteger conflictsRemaining) {
        return interceptingUpdateFactory(jdbcUrl, user, password, (type, id) -> {
            if (conflictsRemaining.getAndDecrement() > 0)
                bumpAggregateVersion(jdbcUrl, user, password, oldKeyCipher, codec, type, id);
        });
    }

    @FunctionalInterface
    private interface RotationRace {
        void beforeUpdate(String type, String id) throws Exception;
    }

    private static JdbcUnitOfWork.ConnectionFactory interceptingUpdateFactory(
            String jdbcUrl, String user, String password, RotationRace race) {
        return () -> {
            Connection realConn = DriverManager.getConnection(jdbcUrl, user, password);
            return (Connection) Proxy.newProxyInstance(
                    Connection.class.getClassLoader(),
                    new Class<?>[]{Connection.class},
                    (proxy, method, args) -> {
                        if ("prepareStatement".equals(method.getName())
                                && args != null
                                && args.length == 1
                                && args[0] instanceof String sql
                                && sql.startsWith("UPDATE aggregate_snapshot SET payload=?")) {
                            PreparedStatement realPs = realConn.prepareStatement(sql);
                            return proxyConflictingUpdateStatement(
                                    realPs, race);
                        }
                        try {
                            return method.invoke(realConn, args);
                        } catch (InvocationTargetException e) {
                            throw e.getTargetException();
                        }
                    });
        };
    }

    private static PreparedStatement proxyConflictingUpdateStatement(
            PreparedStatement realPs, RotationRace race) {
        final String[] boundType = {null};
        final String[] boundId = {null};
        return (PreparedStatement) Proxy.newProxyInstance(
                PreparedStatement.class.getClassLoader(),
                new Class<?>[]{PreparedStatement.class},
                (proxy, method, args) -> {
                    if ("setString".equals(method.getName()) && args != null && args.length == 2) {
                        int idx = (Integer) args[0];
                        if (idx == 2) {
                            boundType[0] = (String) args[1];
                        } else if (idx == 3) {
                            boundId[0] = (String) args[1];
                        }
                    }
                    if ("executeUpdate".equals(method.getName())
                            && boundType[0] != null
                            && boundId[0] != null) {
                        race.beforeUpdate(boundType[0], boundId[0]);
                    }
                    try {
                        return method.invoke(realPs, args);
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
    }

    private static void bumpAggregateVersion(String jdbcUrl, String user, String password,
            AggregateEnvelopeCipher oldKeyCipher, RecordJsonCodec codec, String type, String id) throws Exception {
        try (Connection sideConn = DriverManager.getConnection(jdbcUrl, user, password)) {
            long curVer;
            String curPayload;
            try (PreparedStatement q = sideConn.prepareStatement(
                    "SELECT version, payload FROM aggregate_snapshot WHERE aggregate_type=? AND aggregate_id=?")) {
                q.setString(1, type);
                q.setString(2, id);
                try (ResultSet rs = q.executeQuery()) {
                    rs.next();
                    curVer = rs.getLong(1);
                    curPayload = rs.getString(2);
                }
            }
            String plain = oldKeyCipher.decryptIfNeeded(type, id, curPayload);
            @SuppressWarnings("unchecked")
            var map = new LinkedHashMap<String, Object>((Map<String, Object>) codec.parse(plain));
            map.put("version", curVer + 1);
            String bumpedPlain = codec.encode(map);
            String bumpedK1 = oldKeyCipher.encrypt(type, id, bumpedPlain);
            try (PreparedStatement u = sideConn.prepareStatement(
                    "UPDATE aggregate_snapshot SET version=?, payload=? WHERE aggregate_type=? AND aggregate_id=?")) {
                u.setLong(1, curVer + 1);
                u.setString(2, bumpedK1);
                u.setString(3, type);
                u.setString(4, id);
                u.executeUpdate();
            }
        }
    }

    private static void assertRestoreRejected(
            Path repoRoot,
            Path mysqlBinDir,
            String restoreJdbcUrl,
            String restoreUser,
            String restorePassword,
            String restoreDb,
            Path encryptedBundle,
            String backupKeyHex,
            String javaCp) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(
                resolvePythonBinary(),
                repoRoot.resolve("tools/restore_verify.py").toString(),
                "--backup", encryptedBundle.toString(),
                "--restore-jdbc-url", restoreJdbcUrl,
                "--restore-user", restoreUser,
                "--password-env", "RESTORE_VERIFY_PASSWORD",
                "--temp-schema", restoreDb,
                "--mysql-bin", mysqlBinDir.toString());
        pb.directory(repoRoot.toFile());
        pb.environment().put("RESTORE_VERIFY_PASSWORD", restorePassword == null ? "" : restorePassword);
        pb.environment().remove("JDBC_URL");
        pb.environment().remove("DB_USER");
        pb.environment().remove("DB_PASSWORD");
        pb.environment().put("BACKUP_ENCRYPTION_KEY", backupKeyHex);
        pb.environment().put("PII_KEYS", "k2:" + KEY_2_HEX);
        pb.environment().put("PII_ACTIVE_KEY_ID", "k2");
        pb.environment().put("JAVA_CLASSPATH", javaCp);
        Process proc = pb.start();
        proc.getInputStream().readAllBytes();
        proc.getErrorStream().readAllBytes();
        assertNotEquals(0, proc.waitFor(), "Expected restore_verify.py to reject bundle: " + encryptedBundle);
    }

    private static Path buildForgedEncryptedBundle(
            Path outEnc, String sqlContent, byte[] tarGzBytes, byte[] backupKey32, RecordJsonCodec codec)
            throws Exception {
        byte[] sqlBytes = sqlContent.getBytes(StandardCharsets.UTF_8);
        var manifest = new LinkedHashMap<String, Object>();
        manifest.put("formatVersion", 1);
        manifest.put("createdAt", "2026-11-27T02:00:00Z");
        manifest.put("sourceDatabase", "forged_test");
        manifest.put("cipher", "AES-256-GCM");
        manifest.put("aad", outEnc.getFileName().toString());
        manifest.put("files", Map.of(
                "database.sql", Map.of("sha256", Crypto.sha256Bytes(sqlBytes), "sizeBytes", sqlBytes.length),
                "private-evidence.tar.gz",
                Map.of("sha256", Crypto.sha256Bytes(tarGzBytes), "sizeBytes", tarGzBytes.length)));
        manifest.put("evidenceBlobCount", 0);
        manifest.put("evidenceFiles", Map.of());
        byte[] manifestBytes = codec.encode(manifest).getBytes(StandardCharsets.UTF_8);

        Path bundleZip = outEnc.resolveSibling(outEnc.getFileName() + ".plain.zip");
        try (var zos = new ZipOutputStream(Files.newOutputStream(bundleZip))) {
            writeZipEntry(zos, "manifest.json", manifestBytes);
            writeZipEntry(zos, "database.sql", sqlBytes);
            writeZipEntry(zos, "private-evidence.tar.gz", tarGzBytes);
        }
        try {
            BackupArchiveCipher.encryptFile(bundleZip, outEnc, backupKey32, outEnc.getFileName().toString());
            return outEnc;
        } finally {
            Files.deleteIfExists(bundleZip);
        }
    }

    private static byte[] emptyGzipTarBytes() throws Exception {
        var baos = new ByteArrayOutputStream();
        try (var gzos = new GZIPOutputStream(baos)) {
            gzos.write(new byte[1024]);
        }
        return baos.toByteArray();
    }

    private static byte[] singleMemberGzipTarBytes(String fileName, byte[] data) throws Exception {
        byte[] header = new byte[512];
        byte[] nameBytes = fileName.getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(nameBytes, 0, header, 0, nameBytes.length);
        writeOctal(header, 100, 8, 0644);
        writeOctal(header, 108, 8, 0);
        writeOctal(header, 116, 8, 0);
        writeOctal(header, 124, 12, data.length);
        writeOctal(header, 136, 12, 1_700_000_000L);
        for (int i = 148; i < 156; i++) {
            header[i] = ' ';
        }
        header[156] = '0';
        int sum = 0;
        for (byte b : header) {
            sum += (b & 0xFF);
        }
        String chk = String.format(java.util.Locale.ROOT, "%06o\0 ", sum);
        System.arraycopy(chk.getBytes(StandardCharsets.US_ASCII), 0, header, 148, 8);

        var baos = new ByteArrayOutputStream();
        try (var gzos = new GZIPOutputStream(baos)) {
            gzos.write(header);
            gzos.write(data);
            int pad = (512 - (data.length % 512)) % 512;
            if (pad > 0) {
                gzos.write(new byte[pad]);
            }
            gzos.write(new byte[1024]);
        }
        return baos.toByteArray();
    }

    private static void writeOctal(byte[] buf, int offset, int length, long val) {
        String oct = Long.toOctalString(val);
        int pad = length - 1 - oct.length();
        for (int i = 0; i < pad; i++) {
            buf[offset + i] = '0';
        }
        byte[] digits = oct.getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(digits, 0, buf, offset + Math.max(0, pad), digits.length);
        buf[offset + length - 1] = 0;
    }

    private static void writeZipEntry(ZipOutputStream zos, String name, byte[] bytes) throws Exception {
        zos.putNextEntry(new ZipEntry(name));
        zos.write(bytes);
        zos.closeEntry();
    }

    // Exit only in the forked test JVM, at the real file publication boundary.
    public static final class InterruptedUpload {
        public static void main(String[] args) throws Exception {
            var env = System.getenv();
            Path dataDir = Path.of(env.get("DATA_DIR"));
            var store = new LocalBlobStore(dataDir.resolve("private-evidence"));
            try (var runtime = new RuntimeWiring(env)) {
                var interruptedStore = new BlobPort() {
                    public String store(String fileId, byte[] content) {
                        String key = store.store(fileId, content);
                        try {
                            Files.writeString(dataDir.resolveSibling("published-key"), key);
                        } catch (java.io.IOException failure) {
                            throw new java.io.UncheckedIOException(failure);
                        }
                        Runtime.getRuntime().halt(42);
                        throw new AssertionError("Unreachable after halt");
                    }
                    public byte[] read(String key) {
                        return store.read(key);
                    }
                    public void deleteIfExists(String key) {
                        store.deleteIfExists(key);
                    }
                };
                new EvidenceCases(runtime.support, interruptedStore).upload(new Actor(args[0]), "interrupt-upload",
                        new ScalarRequests.EvidenceUpload("image/png", PNG_BASE64, "PRODUCT"));
            }
        }
    }

    private static Map<String, String> runtimeEnv(
            String jdbcUrl,
            String user,
            String password,
            Path dataDir,
            String piiKeys,
            String activeKid,
            String bootstrapLogin,
            String bootstrapPassword) {
        var env = new LinkedHashMap<String, String>();
        env.put("LIVE_MODE", "false");
        env.put("STORE_BACKEND", "mysql");
        env.put("JDBC_URL", jdbcUrl);
        env.put("DB_USER", user);
        env.put("DB_PASSWORD", password == null ? "" : password);
        env.put("DATA_DIR", dataDir.toAbsolutePath().toString());
        env.put("DISK_MIN_FREE_BYTES", "1024");
        env.put("PICKUP_SECRET", "wt54-it-pickup-secret-not-for-prod-0123456789abcdef");
        env.put("PII_KEYS", piiKeys);
        env.put("PII_ACTIVE_KEY_ID", activeKid);
        env.put("BANK_TRANSFER_ENABLED", "true");
        env.put("TEST_PAYMENTS_ENABLED", "true");
        if (bootstrapLogin != null && !bootstrapLogin.isBlank()) {
            env.put("BOOTSTRAP_ADMIN_LOGIN", bootstrapLogin);
            env.put("BOOTSTRAP_ADMIN_PASSWORD", bootstrapPassword);
        }
        return env;
    }

    private static Map<?, ?> queryData(RuntimeWiring runtime, String token, String path, Map<String, String> query) {
        var response = runtime.router.handle(new Request("GET", path, query,
                Map.of("authorization", "Bearer " + token), "", "127.0.0.1"));
        assertEquals(200, response.status());
        var envelope = (Map<?, ?>) runtime.support.codec.parse(new String(response.body(), StandardCharsets.UTF_8));
        return (Map<?, ?>) envelope.get("data");
    }

    @SuppressWarnings("unchecked")
    private static Object invokeCmd(RuntimeWiring rt, String bearerToken, String cmdName, Object payload) {
        Response res = rt.router.handle(new Request(
                "POST",
                "/api/commands/" + cmdName,
                Map.of(),
                Map.of("authorization", "Bearer " + bearerToken, "idempotency-key", "idem_" + UUID.randomUUID()),
                rt.support.codec.encode(payload),
                "127.0.0.1"));
        String body = new String(res.body(), StandardCharsets.UTF_8);
        assertEquals(200, res.status(), "Command " + cmdName + " failed: " + body);
        Map<String, Object> root = (Map<String, Object>) rt.support.codec.parse(body);
        return root.get("data");
    }

    private static <T> T invokeCmdAs(
            RuntimeWiring rt, String bearerToken, String cmdName, Object payload, Class<T> type) {
        Object data = invokeCmd(rt, bearerToken, cmdName, payload);
        return rt.support.codec.convertSnapshot(data, type);
    }

    private static HikariDataSource pool(String url, String user, String password) {
        var cfg = new HikariConfig();
        cfg.setJdbcUrl(url);
        cfg.setUsername(user);
        cfg.setPassword(password);
        cfg.setMaximumPoolSize(4);
        cfg.setMinimumIdle(1);
        return new HikariDataSource(cfg);
    }

    private static void recreateDatabase(Connection admin, String dbName) throws Exception {
        if (!dbName.matches("[a-z0-9_]+_test")) {
            throw new IllegalArgumentException("Refusing non-test schema: " + dbName);
        }
        try (Statement st = admin.createStatement()) {
            st.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            st.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    private static void dropDatabaseQuietly(Connection admin, String dbName) {
        if (!dbName.matches("[a-z0-9_]+_test")) {
            return;
        }
        try (Statement st = admin.createStatement()) {
            st.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (Exception ignored) {
        }
    }

    private static Path resolveRepoRoot() {
        Path cwd = Path.of("").toAbsolutePath().normalize();
        if (Files.isRegularFile(cwd.resolve("tools/backup_market.py"))) {
            return cwd;
        }
        if (cwd.getParent() != null && Files.isRegularFile(cwd.getParent().resolve("tools/backup_market.py"))) {
            return cwd.getParent();
        }
        throw new IllegalStateException("Cannot locate repository root from " + cwd);
    }

    private static void assertBackupMismatch(String jdbcUrl, String user, String password, Path dataDir,
            Path output, Path mysqlBinDir, String reason, String storageKey) throws Exception {
        Process backup = backupCommand(jdbcUrl, user, password, dataDir, output, mysqlBinDir)
                .redirectErrorStream(true).start();
        String diagnostic = new String(backup.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertNotEquals(0, backup.waitFor(), diagnostic);
        assertTrue(diagnostic.contains(reason + ": " + storageKey), diagnostic);
        assertFalse(Files.exists(output));
    }

    private static ProcessBuilder backupCommand(String jdbcUrl, String user, String password, Path dataDir,
            Path output, Path mysqlBinDir) {
        Path repoRoot = resolveRepoRoot();
        var pb = new ProcessBuilder(resolvePythonBinary(), repoRoot.resolve("tools/backup_market.py").toString(),
                "--jdbc-url", jdbcUrl, "--user", user, "--password-env", "MYSQL_TEST_PASSWORD",
                "--data-dir", dataDir.toString(), "--out", output.toString(), "--mysql-bin", mysqlBinDir.toString());
        pb.directory(repoRoot.toFile());
        pb.environment().put("MYSQL_TEST_PASSWORD", password == null ? "" : password);
        pb.environment().put("PII_KEYS", "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX);
        pb.environment().put("BACKUP_ENCRYPTION_KEY", BACKUP_KEY_HEX);
        pb.environment().put("JAVA_CLASSPATH", System.getProperty("java.class.path"));
        return pb;
    }

    private static void assertZeroEvidenceBackup(String jdbcUrl, String user, String password, Path workDir,
            Path mysqlBinDir) throws Exception {
        Path dataDir = Files.createDirectory(workDir.resolve("zero-evidence-data"));
        Path evidenceDir = Files.createDirectory(dataDir.resolve("private-evidence"));
        Path archive = workDir.resolve("zero-evidence.enc");
        Process empty = backupCommand(jdbcUrl, user, password, dataDir, archive, mysqlBinDir)
                .redirectErrorStream(true).start();
        String output = new String(empty.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertEquals(0, empty.waitFor(), output);
        var report = (Map<?, ?>) new RecordJsonCodec().parse(output.strip());
        assertEquals("ENCRYPTED_BACKUP_READY", report.get("status"));
        assertEquals(0L, ((Number) report.get("dbEvidenceCount")).longValue());
        assertEquals(0L, ((Number) report.get("evidenceBlobCount")).longValue());
        assertTrue(Files.size(archive) > 64);

        Files.delete(evidenceDir);
        Path rejected = workDir.resolve("missing-evidence.enc");
        Process missing = backupCommand(jdbcUrl, user, password, dataDir, rejected, mysqlBinDir)
                .redirectErrorStream(true).start();
        String diagnostic = new String(missing.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertNotEquals(0, missing.waitFor(), diagnostic);
        assertTrue(diagnostic.contains("Evidence directory does not exist or is not a directory"), diagnostic);
        assertFalse(Files.exists(rejected));
        assertFalse(Files.exists(evidenceDir));
    }

    private static Path resolveMysqlBinDir() {
        List<String> candidates = new ArrayList<>();
        String envDir = System.getenv("MYSQL_BIN_DIR");
        if (envDir != null && !envDir.isBlank()) {
            candidates.add(envDir);
        }
        String pathEnv = System.getenv("PATH");
        if (pathEnv != null) {
            for (String entry : pathEnv.split(Pattern.quote(System.getProperty("path.separator")))) {
                if (!entry.isBlank()) {
                    candidates.add(entry);
                }
            }
        }
        candidates.add("D:/develop/mysql-8.0.31-winx64/bin");
        candidates.add("C:/Program Files/MySQL/MySQL Server 8.0/bin");
        boolean windows = System.getProperty("os.name", "").toLowerCase().contains("win");
        String dumpExe = windows ? "mysqldump.exe" : "mysqldump";
        String mysqlExe = windows ? "mysql.exe" : "mysql";
        for (String dir : candidates) {
            Path p = Path.of(dir);
            if (Files.isRegularFile(p.resolve(dumpExe)) && Files.isRegularFile(p.resolve(mysqlExe))) {
                return p;
            }
        }
        throw new IllegalStateException("MySQL backup integration requires mysql and mysqldump; set MYSQL_BIN_DIR");
    }

    private static String resolvePythonBinary() {
        boolean windows = System.getProperty("os.name", "").toLowerCase().contains("win");
        String pathEnv = System.getenv("PATH");
        if (pathEnv != null) {
            for (String name : windows ? List.of("python.exe", "python3.exe") : List.of("python3", "python")) {
                for (String entry : pathEnv.split(Pattern.quote(System.getProperty("path.separator")))) {
                    if (!entry.isBlank() && Files.isRegularFile(Path.of(entry).resolve(name))) {
                        return Path.of(entry).resolve(name).toString();
                    }
                }
            }
        }
        return windows ? "python" : "python3";
    }
    private static void verifyHistoricalReconciliationAndRotation(String url, String user, String password, Path blobs)
            throws Exception {
        var codec = new RecordJsonCodec();
        var oldCipher = AggregateEnvelopeCipher.fromKeyringSpec("k1:" + KEY_1_HEX, "k1", codec);
        var keys = "k1:" + KEY_1_HEX + ",k2:" + KEY_2_HEX;
        var newCipher = AggregateEnvelopeCipher.fromKeyringSpec(keys, "k2", codec);
        var strict = Map.of("PII_KEYS", keys, "PII_ALLOW_PLAINTEXT_READ", "false");
        String id = "historic-recon";
        // Exact persisted components of Records.Reconciliation before cc4ab44 (#53).
        var legacy = new LinkedHashMap<String, Object>(Map.of("id", id, "version", 0, "ownerId", "operator",
                "merchantId", "shop", "createdAt", "2026-01-01T00:00:00Z", "sourceReference", "statement",
                "mismatches", List.of("difference"), "comparedRows", 3));
        String envelope = oldCipher.encrypt("Reconciliation", id, codec.encode(legacy));
        String where = " WHERE aggregate_type='Reconciliation' AND aggregate_id='historic-recon'";
        try (var conn = DriverManager.getConnection(url, user, password);
                var sql = conn.createStatement();
                var payload = conn.prepareStatement("UPDATE aggregate_snapshot SET payload=?" + where);
                var insert = conn.prepareStatement("INSERT INTO aggregate_snapshot "
                        + "(aggregate_type,aggregate_id,version,owner_id,merchant_id,aggregate_state,payload_schema_version,payload) "
                        + "VALUES ('Reconciliation','historic-recon',0,'operator','shop','',2,?)")) {
            insert.setString(1, envelope);
            assertEquals(1, insert.executeUpdate());
            try {
                assertEquals(1,
                        RestoreIntegrityVerifier.verify(url, user, password, blobs, strict).decodedAggregates());
                sql.executeUpdate("UPDATE aggregate_snapshot SET merchant_id='wrong'" + where);
                assertRestoreFailure(url, user, password, blobs, strict, "metadata mismatch");
                sql.executeUpdate("UPDATE aggregate_snapshot SET merchant_id='shop',aggregate_state='MATCHED'" + where);
                assertRestoreFailure(url, user, password, blobs, strict, "metadata mismatch");
                sql.executeUpdate("UPDATE aggregate_snapshot SET aggregate_state=''" + where);

                // Neither explicit status nor a partly upgraded shape proves the legacy empty state.
                for (String modernField : List.of("status", "periodEnd")) {
                    var modern = new LinkedHashMap<>(legacy);
                    modern.put(modernField, modernField.equals("status") ? "MISMATCH_DETECTED" : null);
                    payload.setString(1, oldCipher.encrypt("Reconciliation", id, codec.encode(modern)));
                    assertEquals(1, payload.executeUpdate());
                    assertRestoreFailure(url, user, password, blobs, strict, "metadata mismatch");
                }

                // Java's numeric conversion accepts 1.5 as longValue() == 1; the startup predicate demands INTEGER.
                sql.executeUpdate("UPDATE aggregate_snapshot SET aggregate_state='MISMATCH_DETECTED', "
                        + "payload=JSON_SET(payload,'$.v',1.5)" + where);
                try (var runtime = new JdbcUnitOfWork(url, user, password, codec, newCipher)) {
                    assertEquals(1, runtime.piiEncryptionStatus().unencryptedCount());
                }
                assertRestoreFailure(url, user, password, blobs, strict,
                        AggregateEnvelopeCipher.PLAINTEXT_FORBIDDEN_CODE);

                payload.setString(1, envelope);
                assertEquals(1, payload.executeUpdate());
                sql.executeUpdate("UPDATE aggregate_snapshot SET payload_schema_version=99" + where);
                var attempts = new AtomicInteger();
                RotationRace promote = (type, rowId) -> {
                    assertEquals("Reconciliation", type);
                    assertEquals(id, rowId);
                    attempts.incrementAndGet();
                    // Independent autocommit connection; the business CAS version remains unchanged.
                    assertEquals(1,
                            sql.executeUpdate("UPDATE aggregate_snapshot SET payload_schema_version=99" + where));
                };
                try (var rotate = new JdbcUnitOfWork(interceptingUpdateFactory(url, user, password, promote),
                        codec, newCipher, null)) {
                    assertEquals("Unsupported aggregate payload schema version: 99",
                            assertThrows(IllegalStateException.class, () -> rotate.reencryptSensitiveAggregates(1))
                                    .getMessage());
                    assertEquals(0, attempts.get());
                    sql.executeUpdate("UPDATE aggregate_snapshot SET payload_schema_version=2" + where);
                    assertEquals("Unsupported aggregate payload schema version: 99",
                            assertThrows(IllegalStateException.class, () -> rotate.reencryptSensitiveAggregates(1))
                                    .getMessage());
                    assertEquals(1, attempts.get());
                }
                try (var row = sql.executeQuery(
                        "SELECT payload,version,payload_schema_version FROM aggregate_snapshot" + where)) {
                    assertTrue(row.next());
                    assertEquals(envelope, row.getString(1));
                    assertEquals(0, row.getLong(2));
                    assertEquals(99, row.getInt(3));
                }
            } finally {
                sql.executeUpdate("DELETE FROM aggregate_snapshot" + where);
            }
        }
    }

    private static void assertRestoreFailure(String url, String user, String password, Path blobs,
            Map<String, String> env, String expected) {
        var error = assertThrows(IllegalStateException.class,
                () -> RestoreIntegrityVerifier.verify(url, user, password, blobs, env));
        assertTrue(error.getMessage().contains(expected), error::getMessage);
    }

    private static void verifySnapshotMetadata(String url, String user, String password, Path blobs) throws Exception {
        var session = new Session("restore-fixture", 0, "fixture",
                java.time.Instant.EPOCH, false);
        try (var uow = new JdbcUnitOfWork(url, user, password, new RecordJsonCodec());
                var conn = DriverManager.getConnection(url, user, password);
                var sql = conn.createStatement()) {
            uow.transact(tx -> {
                tx.save(session, -1);
                return null;
            });
            String where = " WHERE aggregate_type='Session' AND aggregate_id='restore-fixture'";
            try {
                sql.executeUpdate("UPDATE aggregate_snapshot SET version=7" + where);
                var mismatch = assertThrows(IllegalStateException.class,
                        () -> RestoreIntegrityVerifier.verify(url, user, password, blobs, Map.of()));
                assertTrue(mismatch.getMessage().contains("metadata mismatch"));
                sql.executeUpdate("UPDATE aggregate_snapshot SET version=0,payload_schema_version=99" + where);
                assertThrows(IllegalStateException.class,
                        () -> uow.readOnly(tx -> tx.get(session.getClass(), session.id())));
                assertThrows(com.yifulu.market.types.BusinessException.class,
                        () -> uow.transact(tx -> {
                            tx.save(session.revoke(), 0);
                            return null;
                        }));
                try (var row = sql
                        .executeQuery("SELECT version,payload_schema_version FROM aggregate_snapshot" + where)) {
                    assertTrue(row.next());
                    assertEquals(0, row.getLong(1));
                    assertEquals(99, row.getInt(2));
                }
            } finally {
                sql.executeUpdate("DELETE FROM aggregate_snapshot" + where);
            }
        }
    }
}
