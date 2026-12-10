package com.yifulu.market;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierCreateRequestDTO;
import com.yifulu.market.api.dto.merchant.SupplierStateChangeRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.trade.CheckoutPreviewResponseDTO;
import com.yifulu.market.api.dto.trade.TradeOrderResponseDTO;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.verification.MockMvcApiDriver;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * PR-BIZ-02 Real MySQL 8 Multi-Connection CyclicBarrier Concurrency & Snapshot Isolation IT:
 * 1. Concurrent Supplier disablement & Category disablement vs CheckoutCases.place / CartCases.cart
 *    across separate MySQL connections -> linearizable stock reservation & zero deadlocks.
 * 2. Concurrent case/whitespace SKU variants ("sku-conc" vs " SKU-CONC ") -> MySQL unique_claim
 *    admits exactly one winner and rejects the second with UNIQUE_CLAIM_CONFLICT.
 * 3. Persisted TradeOrder sellerType & null-cost dropship snapshot isolation across merchant/offer mutations.
 */
class Phase2Pr02SnapshotIsolationIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");
    private static final String PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    private static final String USER_PASS = "Pr02#MemberPassw0rd_2026!";

    private record HttpOutcome(int status, String code, String body) {}

    @Test
    void categorySupplierConcurrencyCaseInsensitiveSkuAndOrderSnapshotsHoldOnMySql() throws Exception {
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
        String testDb = "yifulu_pr02_iso_" + suffix + "_test";
        String testJdbcUrl = prefixUrl + testDb + querySuffix;

        Path workDir = Files.createTempDirectory("yifulu-pr02-it-");
        Path dataDir = workDir.resolve("data");
        ExecutorService executor = Executors.newFixedThreadPool(8);

        try (Connection adminConn = DriverManager.getConnection(baseJdbcUrl, user, password)) {
            recreateDatabase(adminConn, testDb);
            try (HikariDataSource pool = pool(testJdbcUrl, user, password)) {
                MarketFlywayMigrator.migrateRelationalV2(pool, DiagnosticLogPort.NOOP, "classpath:db/migration-v2");
                String adminLogin = "pr02_admin_" + suffix;
                String adminPass = "Pr02#StrongAdminPass_2026!";
                var env = runtimeEnv(testJdbcUrl, user, password, dataDir, adminLogin, adminPass);

                try (var rt = new RuntimeWiring(
                        env, pool, null, null, RelationalEngineFactory.createUnitOfWork(pool, env), null)) {
                    var adminAuth = rt.identity.login(adminLogin, adminPass);
                    var sellerAuth = rt.identity.register("pr02_seller_" + suffix, USER_PASS);
                    var reviewerAuth = rt.identity.register("pr02_reviewer_" + suffix, USER_PASS);
                    var financeAuth = rt.identity.register("pr02_finance_" + suffix, USER_PASS);
                    var buyerAuth = rt.identity.register("pr02_buyer_" + suffix, USER_PASS);

                    invokeOk(rt, adminAuth.token(), "platform.roles",
                            new RoleChangeRequestDTO(reviewerAuth.userId(), Set.of("REVIEWER")));
                    invokeOk(rt, adminAuth.token(), "platform.roles",
                            new RoleChangeRequestDTO(financeAuth.userId(), Set.of("FINANCE")));

                    Evidence sellerQual = invokeAs(rt, sellerAuth.token(), "evidence.upload",
                            new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"),
                            Evidence.class);
                    Merchant mer = invokeAs(rt, sellerAuth.token(), "merchant.apply",
                            new MerchantApplyRequestDTO("PR02快照隔离商行", sellerQual.id(), Set.of("GENERAL")),
                            Merchant.class);
                    invokeOk(rt, reviewerAuth.token(), "merchant.review",
                            new Commands.MerchantReview(mer.id(), true, "审核通过", "payee-pr02-mer", "MERCHANT"));
                    Evidence prodImg = invokeAs(rt, sellerAuth.token(), "evidence.upload",
                            new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "PRODUCT"), Evidence.class);

                    // 1. Concurrent case-insensitive merchantSku claim on real MySQL unique_claim
                    for (int round = 0; round < 8; round++) {
                        final int idx = round;
                        CyclicBarrier skuBarrier = new CyclicBarrier(2);
                        Future<HttpOutcome> lowerFuture = executor.submit(() -> {
                            skuBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, sellerAuth.token(), "wholesale.create",
                                    new Commands.WholesaleCreate(
                                            mer.id(), "spu-case-" + idx, "sku-conc-" + idx, "小写SKU" + idx,
                                            "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                                            Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 10));
                        });
                        Future<HttpOutcome> upperFuture = executor.submit(() -> {
                            skuBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, sellerAuth.token(), "wholesale.create",
                                    new Commands.WholesaleCreate(
                                            mer.id(), "spu-case-" + idx, "  SKU-CONC-" + idx + "  ", "大写SKU" + idx,
                                            "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                                            Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 10));
                        });
                        HttpOutcome outA = lowerFuture.get(20, TimeUnit.SECONDS);
                        HttpOutcome outB = upperFuture.get(20, TimeUnit.SECONDS);
                        int okCount = (outA.status() == 200 ? 1 : 0) + (outB.status() == 200 ? 1 : 0);
                        assertEquals(1, okCount, "Exactly one case-variant SKU must win: " + outA + " vs " + outB);
                        HttpOutcome loser = outA.status() == 200 ? outB : outA;
                        assertEquals(409, loser.status(), loser.body());
                        assertEquals("UNIQUE_CLAIM_CONFLICT", loser.code());
                    }

                    // 2. Concurrent Supplier disablement & Category disablement vs order.place
                    Supplier sup = invokeAs(rt, sellerAuth.token(), "supplier.create",
                            new SupplierCreateRequestDTO(mer.id(), "PR02并发代发厂", "周厂长", "13912345678", ""),
                            Supplier.class);
                    for (int round = 0; round < 6; round++) {
                        invokeOk(rt, sellerAuth.token(), "supplier.setState",
                                new SupplierStateChangeRequestDTO(sup.id(), "ACTIVE", "重置启用"));
                        WholesaleOffer dropOffer = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                                new Commands.WholesaleCreate(
                                        mer.id(), "spu-sup-" + round, "sku-sup-" + round, "代发品" + round,
                                        "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 1200)), "",
                                        Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 10, Map.of(),
                                        "SUPPLIER_DROPSHIP", sup.id(), "SUP-" + round, null),
                                WholesaleOffer.class);
                        invokeOk(rt, reviewerAuth.token(), "listing.review",
                                new ListingReviewRequestDTO(dropOffer.id(), dropOffer.version(), true, "通过"));

                        var dropPreview = new Commands.Preview(List.of(new Commands.Selection(dropOffer.id(), 2, "")),
                                new Delivery("SHIP", "收货人", "13800138001", "杭州市西湖区88号"));
                        CheckoutPreviewResponseDTO quote = invokeAs(rt, buyerAuth.token(), "checkout.preview",
                                dropPreview,
                                CheckoutPreviewResponseDTO.class);

                        CyclicBarrier supBarrier = new CyclicBarrier(2);
                        Future<HttpOutcome> placeFuture = executor.submit(() -> {
                            supBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, buyerAuth.token(), "order.place",
                                    new Commands.PlaceOrder(dropPreview.selections(), dropPreview.delivery(),
                                            dropPreview.pickupPointId(), dropPreview.fromCart(), quote.totalCents()));
                        });
                        Future<HttpOutcome> disableSupFuture = executor.submit(() -> {
                            supBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, sellerAuth.token(), "supplier.setState",
                                    new SupplierStateChangeRequestDTO(sup.id(), "DISABLED", "并发停用供应商"));
                        });
                        HttpOutcome placeOut = placeFuture.get(20, TimeUnit.SECONDS);
                        HttpOutcome disableOut = disableSupFuture.get(20, TimeUnit.SECONDS);
                        assertEquals(200, disableOut.status(), disableOut.body());
                        InventoryItem finalStock = rt.support.uow
                                .readOnly(tx -> tx.get(InventoryItem.class, dropOffer.id()));
                        if (placeOut.status() == 200) {
                            assertEquals(2, finalStock.reserved());
                        } else {
                            assertTrue(
                                    Set.of("SUPPLIER_DISABLED", "CHECKOUT_CHANGED_REPREVIEW").contains(placeOut.code()),
                                    "Unexpected place rejection on supplier disable: " + placeOut);
                            assertEquals(0, finalStock.reserved());
                        }
                    }

                    invokeOk(rt, sellerAuth.token(), "supplier.setState",
                            new SupplierStateChangeRequestDTO(sup.id(), "ACTIVE", "恢复合作"));

                    for (int round = 0; round < 6; round++) {
                        invokeOk(rt, adminAuth.token(), "category.save",
                                new Commands.CategorySave("GENERAL", "日用百货", "",
                                        Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 10, true));
                        WholesaleOffer catOffer = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                                new Commands.WholesaleCreate(
                                        mer.id(), "spu-cat-" + round, "sku-cat-" + round, "类目品" + round,
                                        "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 800)), "",
                                        Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 10),
                                WholesaleOffer.class);
                        invokeOk(rt, reviewerAuth.token(), "listing.review",
                                new ListingReviewRequestDTO(catOffer.id(), catOffer.version(), true, "通过"));

                        var catPreview = new Commands.Preview(List.of(new Commands.Selection(catOffer.id(), 4, "")),
                                new Delivery("SHIP", "收货人", "13800138001", "杭州市西湖区99号"));
                        CheckoutPreviewResponseDTO quote = invokeAs(rt, buyerAuth.token(), "checkout.preview",
                                catPreview,
                                CheckoutPreviewResponseDTO.class);

                        CyclicBarrier catBarrier = new CyclicBarrier(2);
                        Future<HttpOutcome> placeFuture = executor.submit(() -> {
                            catBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, buyerAuth.token(), "order.place",
                                    new Commands.PlaceOrder(catPreview.selections(), catPreview.delivery(),
                                            catPreview.pickupPointId(), catPreview.fromCart(), quote.totalCents()));
                        });
                        Future<HttpOutcome> disableCatFuture = executor.submit(() -> {
                            catBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, adminAuth.token(), "category.save",
                                    new Commands.CategorySave("GENERAL", "日用百货停用", "",
                                            Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 10, false));
                        });
                        HttpOutcome placeOut = placeFuture.get(20, TimeUnit.SECONDS);
                        HttpOutcome disableCatOut = disableCatFuture.get(20, TimeUnit.SECONDS);
                        assertEquals(200, disableCatOut.status(), disableCatOut.body());
                        InventoryItem finalStock = rt.support.uow
                                .readOnly(tx -> tx.get(InventoryItem.class, catOffer.id()));
                        if (placeOut.status() == 200) {
                            assertEquals(4, finalStock.reserved());
                        } else {
                            assertEquals("CATEGORY_NOT_ALLOWED", placeOut.code(), placeOut.body());
                            assertEquals(0, finalStock.reserved());
                        }
                    }

                    // Restore GENERAL and verify MySQL persistence of sellerType & null-cost dispatch isolation
                    invokeOk(rt, adminAuth.token(), "category.save",
                            new Commands.CategorySave("GENERAL", "日用百货", "",
                                    Set.of(MarketScene.CLEARANCE, MarketScene.WHOLESALE), 10, true));

                    WholesaleOffer nullCostDrop = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                            new Commands.WholesaleCreate(
                                    mer.id(), "spu-iso", "sku-iso-nullcost", "隔离测试代发品",
                                    "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 2000)), "",
                                    Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 10, Map.of(),
                                    "SUPPLIER_DROPSHIP", sup.id(), "ISO-01", null),
                            WholesaleOffer.class);
                    invokeOk(rt, reviewerAuth.token(), "listing.review",
                            new ListingReviewRequestDTO(nullCostDrop.id(), nullCostDrop.version(), true, "通过"));

                    var p3p = new Commands.Preview(List.of(new Commands.Selection(nullCostDrop.id(), 1, "")),
                            new Delivery("SHIP", "收货人", "13800138001", "杭州市西湖区100号"));
                    CheckoutPreviewResponseDTO q3p = invokeAs(rt, buyerAuth.token(), "checkout.preview",
                            p3p,
                            CheckoutPreviewResponseDTO.class);
                    TradeOrderResponseDTO ord3p = invokeAs(rt, buyerAuth.token(), "order.place",
                            new Commands.PlaceOrder(p3p.selections(), p3p.delivery(), p3p.pickupPointId(),
                                    p3p.fromCart(), q3p.totalCents()),
                            TradeOrderResponseDTO.class);
                    assertEquals("MERCHANT", ord3p.sellerType());
                    assertEquals("MERCHANT",
                            rt.support.uow.readOnly(tx -> tx.get(TradeOrder.class, ord3p.id()).sellerType()));

                    // Revise offer to add supplierCostCents=1500 and change merchant to SELF_OPERATED BEFORE paying ord3p
                    invokeOk(rt, sellerAuth.token(), "listing.suspend",
                            new ListingSuspendRequestDTO(nullCostDrop.id(), "补录底价"));
                    long suspendedOfferVersion = rt.support.uow
                            .readOnly(tx -> tx.get(WholesaleOffer.class, nullCostDrop.id()).version());
                    invokeOk(rt, sellerAuth.token(), "wholesale.revise",
                            new Commands.WholesaleRevise(nullCostDrop.id(), suspendedOfferVersion, "隔离测试代发品", "desc",
                                    List.of(prodImg.id()), Set.of(DeliveryMethod.SHIP), 0, Map.of(),
                                    "SUPPLIER_DROPSHIP", sup.id(), "ISO-01", 1500L));
                    invokeOk(rt, reviewerAuth.token(), "merchant.sellerType",
                            new Commands.MerchantSellerTypeChange(mer.id(), "SELF_OPERATED", "转为自营"));

                    PaymentOrder pay3p = invokeAs(rt, buyerAuth.token(), "payment.create",
                            new PaymentCreateRequestDTO(ord3p.id(), "TEST"), PaymentOrder.class);
                    invokeOk(rt, financeAuth.token(), "payment.testConfirm",
                            new TestPaymentRequestDTO(pay3p.id(), pay3p.amountCents(), pay3p.payeeRef(),
                                    "tx-iso"));

                    var dispatches = rt.support.uow
                            .readOnly(tx -> tx.query(FulfillmentDispatch.class, Repository.Query.all()));
                    var disp = dispatches.stream().filter(d -> d.orderId().equals(ord3p.id())).findFirst()
                            .orElseThrow();
                    assertNull(disp.lines().get(0).supplierCostCents());

                    HttpOutcome invOut = invokeRaw(rt, buyerAuth.token(), "invoice.request",
                            new InvoiceRequestCreateRequestDTO(ord3p.id(), null, "NORMAL", "ENTERPRISE",
                                    "杭州企业有限公司", "91330100MA27XXXXXX", "tax@example.com", "", "", "", ""));
                    assertEquals("INVOICE_SELF_OPERATED_ONLY", invOut.code(), invOut.body());
                }
            } finally {
                dropDatabaseQuietly(adminConn, testDb);
            }
        } finally {
            executor.shutdownNow();
            deleteDirQuietly(workDir);
        }
    }

    private static HttpOutcome invokeRaw(RuntimeWiring rt, String bearerToken, String cmdName, Object payload) {
        var res = MockMvcApiDriver.forRuntime(rt).command(cmdName, bearerToken, "idem_" + UUID.randomUUID(), payload);
        String body = res.bodyText();
        String code = "";
        try {
            Object parsed = rt.support.codec.parse(body);
            if (parsed instanceof Map<?, ?> map && map.get("code") instanceof String c) {
                code = c;
            }
        } catch (Exception ignored) {
        }
        return new HttpOutcome(res.status(), code, body);
    }

    @SuppressWarnings("unchecked")
    private static Object invokeOk(RuntimeWiring rt, String bearerToken, String cmdName, Object payload) {
        HttpOutcome out = invokeRaw(rt, bearerToken, cmdName, payload);
        assertEquals(200, out.status(), "Command " + cmdName + " failed: " + out.body());
        Map<String, Object> root = (Map<String, Object>) rt.support.codec.parse(out.body());
        return root.get("data");
    }

    private static <T> T invokeAs(
            RuntimeWiring rt, String bearerToken, String cmdName, Object payload, Class<T> type) {
        Object data = invokeOk(rt, bearerToken, cmdName, payload);
        return rt.support.codec.convertSnapshot(data, type);
    }

    private static Map<String, String> runtimeEnv(
            String jdbcUrl,
            String user,
            String password,
            Path dataDir,
            String bootstrapLogin,
            String bootstrapPassword) {
        var env = new LinkedHashMap<String, String>();
        env.put("LIVE_MODE", "false");
        env.put("STORE_BACKEND", "mysql-v2");
        env.put("JDBC_URL", jdbcUrl);
        env.put("DB_USER", user);
        env.put("DB_PASSWORD", password == null ? "" : password);
        env.put("DATA_DIR", dataDir.toAbsolutePath().toString());
        env.put("DISK_MIN_FREE_BYTES", "1024");
        env.put("PICKUP_SECRET", "pr02-it-pickup-secret-not-for-prod-0123456789abcdef");
        env.put("BANK_TRANSFER_ENABLED", "true");
        env.put("TEST_PAYMENTS_ENABLED", "true");
        env.put("BOOTSTRAP_ADMIN_LOGIN", bootstrapLogin);
        env.put("BOOTSTRAP_ADMIN_PASSWORD", bootstrapPassword);
        return env;
    }

    private static HikariDataSource pool(String url, String user, String password) {
        var cfg = new HikariConfig();
        cfg.setJdbcUrl(RelationalEngineFactory.ensureUtcJdbcUrl(url));
        cfg.setUsername(user);
        cfg.setPassword(password);
        cfg.setMaximumPoolSize(16);
        cfg.setMinimumIdle(2);
        return new HikariDataSource(cfg);
    }

    private static void recreateDatabase(Connection admin, String dbName) throws Exception {
        try (Statement st = admin.createStatement()) {
            st.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
            st.execute("CREATE DATABASE `" + dbName + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        }
    }

    private static void dropDatabaseQuietly(Connection admin, String dbName) {
        try (Statement st = admin.createStatement()) {
            st.execute("DROP DATABASE IF EXISTS `" + dbName + "`");
        } catch (Exception ignored) {
        }
    }

    private static void deleteDirQuietly(Path root) {
        if (root == null || !Files.exists(root)) {
            return;
        }
        try (var walk = Files.walk(root)) {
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
