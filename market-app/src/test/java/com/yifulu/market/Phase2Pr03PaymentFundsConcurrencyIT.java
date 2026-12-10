package com.yifulu.market;

import com.yifulu.market.api.dto.aftersales.AfterSalesIdRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.aftersales.AfterSalesReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.AbnormalRefundResolutionRequestDTO;
import com.yifulu.market.api.dto.payment.BankClaimRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.RefundConfirmRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.api.dto.trade.CheckoutPreviewResponseDTO;
import com.yifulu.market.api.dto.trade.TradeOrderResponseDTO;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.verification.MockMvcApiDriver;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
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
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * PR-BIZ-03 Real MySQL 8 Multi-Connection CyclicBarrier Concurrency IT:
 * 1. Concurrent cross-merchant payeeRef claim ("payee-conc" vs " PAYEE-CONC ").
 * 2. Concurrent case-variant bank payment claim ("cmb-pay" vs "CMB-PAY") across distinct orders.
 * 3. Concurrent cross-channel offline bank refund reference collision (WeChat ABNORMAL offline resolve vs BANK refund.confirm).
 * 4. Real MySQL persistence of PAYMENT_EXCEPTION immediate StockReservation release & refund.cancel budget release.
 */
class Phase2Pr03PaymentFundsConcurrencyIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");
    private static final String PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    private static final String USER_PASS = "Pr03#MemberPassw0rd_2026!";

    private record HttpOutcome(int status, String code, String body) {}

    @Test
    void crossChannelOfflineBankRefundPayeeAndLateExceptionStockReleaseHoldUnderMySqlConcurrency() throws Exception {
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
        String testDb = "yifulu_pr03_pay_" + suffix + "_test";
        String testJdbcUrl = prefixUrl + testDb + querySuffix;

        Path workDir = Files.createTempDirectory("yifulu-pr03-it-");
        Path dataDir = workDir.resolve("data");
        ExecutorService executor = Executors.newFixedThreadPool(8);

        try (Connection adminConn = DriverManager.getConnection(baseJdbcUrl, user, password)) {
            recreateDatabase(adminConn, testDb);
            try (HikariDataSource pool = pool(testJdbcUrl, user, password)) {
                MarketFlywayMigrator.migrateRelationalV2(pool, DiagnosticLogPort.NOOP, "classpath:db/migration-v2");
                String adminLogin = "pr03_admin_" + suffix;
                String adminPass = "Pr03#StrongAdminPass_2026!";
                var env = runtimeEnv(testJdbcUrl, user, password, dataDir, adminLogin, adminPass);

                try (var rt = new RuntimeWiring(
                        env, pool, null, null, RelationalEngineFactory.createUnitOfWork(pool, env), null)) {
                    var adminAuth = rt.identity.login(adminLogin, adminPass);
                    var sellerAuth = rt.identity.register("pr03_seller_" + suffix, USER_PASS);
                    var reviewerAuth = rt.identity.register("pr03_reviewer_" + suffix, USER_PASS);
                    var finMakerAuth = rt.identity.register("pr03_fin1_" + suffix, USER_PASS);
                    var finCheckerAuth = rt.identity.register("pr03_fin2_" + suffix, USER_PASS);
                    var buyerAuth = rt.identity.register("pr03_buyer_" + suffix, USER_PASS);

                    invokeOk(rt, adminAuth.token(), "platform.roles",
                            new RoleChangeRequestDTO(reviewerAuth.userId(), Set.of("REVIEWER")));
                    invokeOk(rt, adminAuth.token(), "platform.roles",
                            new RoleChangeRequestDTO(finMakerAuth.userId(), Set.of("FINANCE")));
                    invokeOk(rt, adminAuth.token(), "platform.roles",
                            new RoleChangeRequestDTO(finCheckerAuth.userId(), Set.of("FINANCE")));

                    // Link WeChat openId onto buyerAuth for real WeChat simulator flow
                    rt.support.uow.transact(tx -> {
                        var u = tx.getForUpdate(UserAccount.class, buyerAuth.userId());
                        String openId = "wx_open_pr03_" + suffix;
                        tx.claim("wechatOpenId", rt.support.security.hash(openId), u.id());
                        tx.save(new UserAccount(u.id(), u.version() + 1, u.login(), u.passwordHash(), openId,
                                u.platformRoles(), true), u.version());
                        return null;
                    });

                    // 1. Concurrent cross-merchant payeeRef collision on MySQL unique_claim
                    for (int round = 0; round < 6; round++) {
                        final int idx = round;
                        var mOwnerA = rt.identity.register("pr03_m_a_" + idx + "_" + suffix, USER_PASS);
                        var mOwnerB = rt.identity.register("pr03_m_b_" + idx + "_" + suffix, USER_PASS);
                        Evidence qA = invokeAs(rt, mOwnerA.token(), "evidence.upload",
                                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"),
                                Evidence.class);
                        Evidence qB = invokeAs(rt, mOwnerB.token(), "evidence.upload",
                                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"),
                                Evidence.class);
                        Merchant merA = invokeAs(rt, mOwnerA.token(), "merchant.apply",
                                new MerchantApplyRequestDTO("并发商行A" + idx, qA.id(), Set.of("GENERAL")),
                                Merchant.class);
                        Merchant merB = invokeAs(rt, mOwnerB.token(), "merchant.apply",
                                new MerchantApplyRequestDTO("并发商行B" + idx, qB.id(), Set.of("GENERAL")),
                                Merchant.class);

                        CyclicBarrier payeeBarrier = new CyclicBarrier(2);
                        Future<HttpOutcome> fA = executor.submit(() -> {
                            payeeBarrier.await(10, TimeUnit.SECONDS);
                            return invokeCmdRaw(rt, reviewerAuth.token(), "merchant.review",
                                    new Commands.MerchantReview(merA.id(), true, "通过", "payee-dup-" + idx, "MERCHANT"));
                        });
                        Future<HttpOutcome> fB = executor.submit(() -> {
                            payeeBarrier.await(10, TimeUnit.SECONDS);
                            return invokeCmdRaw(rt, reviewerAuth.token(), "merchant.review",
                                    new Commands.MerchantReview(merB.id(), true, "通过", "  PAYEE-DUP-" + idx + "  ",
                                            "MERCHANT"));
                        });
                        HttpOutcome outA = fA.get(20, TimeUnit.SECONDS);
                        HttpOutcome outB = fB.get(20, TimeUnit.SECONDS);
                        int ok = (outA.status() == 200 ? 1 : 0) + (outB.status() == 200 ? 1 : 0);
                        assertEquals(1, ok, "Exactly one merchant payeeRef must win: " + outA + " vs " + outB);
                        HttpOutcome loser = outA.status() == 200 ? outB : outA;
                        assertEquals("UNIQUE_CLAIM_CONFLICT", loser.code(), loser.body());
                    }

                    // Setup SELF_OPERATED merchant and product
                    Evidence sellerQual = invokeAs(rt, sellerAuth.token(), "evidence.upload",
                            new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"),
                            Evidence.class);
                    Merchant selfMer = invokeAs(rt, sellerAuth.token(), "merchant.apply",
                            new MerchantApplyRequestDTO("PR03自营总仓", sellerQual.id(), Set.of("GENERAL")),
                            Merchant.class);
                    invokeOk(rt, reviewerAuth.token(), "merchant.review",
                            new Commands.MerchantReview(selfMer.id(), true, "自营通过", "self-payee-pr03",
                                    "SELF_OPERATED"));
                    Evidence prodImg = invokeAs(rt, sellerAuth.token(), "evidence.upload",
                            new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "PRODUCT"), Evidence.class);
                    WholesaleOffer offer = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                            new Commands.WholesaleCreate(
                                    selfMer.id(), "spu-pr03", "sku-pr03", "自营并发测试品", "GENERAL", "件", 1, 1,
                                    List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0,
                                    "desc", List.of(prodImg.id()), 100),
                            WholesaleOffer.class);
                    invokeOk(rt, reviewerAuth.token(), "listing.review",
                            new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));

                    // 2. Concurrent case-variant bank payment claim across distinct orders
                    for (int round = 0; round < 6; round++) {
                        final int idx = round;
                        TradeOrderResponseDTO ordA = placeOrder(rt, buyerAuth.token(), offer.id(), 1);
                        TradeOrderResponseDTO ordB = placeOrder(rt, buyerAuth.token(), offer.id(), 1);
                        Instant now = rt.support.now();

                        CyclicBarrier bankPayBarrier = new CyclicBarrier(2);
                        Future<HttpOutcome> cA = executor.submit(() -> {
                            bankPayBarrier.await(10, TimeUnit.SECONDS);
                            return invokeCmdRaw(rt, finMakerAuth.token(), "payment.claimBank",
                                    new BankClaimRequestDTO(ordA.id(), "  cmb-pay-conc-" + idx + "  ",
                                            ordA.totalCents(), ordA.payeeRef(), now, "并发认领A"));
                        });
                        Future<HttpOutcome> cB = executor.submit(() -> {
                            bankPayBarrier.await(10, TimeUnit.SECONDS);
                            return invokeCmdRaw(rt, finCheckerAuth.token(), "payment.claimBank",
                                    new BankClaimRequestDTO(ordB.id(), "CMB-PAY-CONC-" + idx,
                                            ordB.totalCents(), ordB.payeeRef(), now, "并发认领B"));
                        });
                        HttpOutcome rA = cA.get(20, TimeUnit.SECONDS);
                        HttpOutcome rB = cB.get(20, TimeUnit.SECONDS);
                        int ok = (rA.status() == 200 ? 1 : 0) + (rB.status() == 200 ? 1 : 0);
                        assertEquals(1, ok, "Exactly one bank payment claim must win: " + rA + " vs " + rB);
                        HttpOutcome loser = rA.status() == 200 ? rB : rA;
                        assertEquals("UNIQUE_CLAIM_CONFLICT", loser.code(), loser.body());
                    }

                    // 3. Concurrent cross-channel offline bank refund reference collision (WECHAT abnormal resolve vs BANK confirmRefund)
                    for (int round = 0; round < 4; round++) {
                        final int idx = round;
                        // Create paid BANK order + REQUESTED refund
                        TradeOrderResponseDTO bankOrd = placeOrder(rt, buyerAuth.token(), offer.id(), 1);
                        invokeOk(rt, finMakerAuth.token(), "payment.claimBank",
                                new BankClaimRequestDTO(bankOrd.id(), "BNK-RF-BASE-" + idx,
                                        bankOrd.totalCents(), bankOrd.payeeRef(), rt.support.now(), "入账"));
                        Evidence asImg1 = invokeAs(rt, buyerAuth.token(), "evidence.upload",
                                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "AFTERSALES"),
                                Evidence.class);
                        var asBank = invokeOkMap(rt, buyerAuth.token(), "aftersales.open",
                                new AfterSalesOpenRequestDTO(bankOrd.id(), "REFUND_ONLY",
                                        Map.of(bankOrd.lines().get(0).lineId(), 1), false, "退货款",
                                        List.of(asImg1.id())));
                        invokeOk(rt, sellerAuth.token(), "aftersales.review",
                                new AfterSalesReviewRequestDTO((String) asBank.get("id"), true, "同意"));
                        var refBank = invokeOkMap(rt, finMakerAuth.token(), "refund.request",
                                new AfterSalesIdRequestDTO((String) asBank.get("id")));
                        String refBankId = (String) refBank.get("id");
                        long amt = ((Number) refBank.get("amountCents")).longValue();

                        // Create paid WECHAT order (via simulator) + ABNORMAL refund
                        TradeOrderResponseDTO wxOrd = placeOrder(rt, buyerAuth.token(), offer.id(), 1);
                        var payWx = invokeOkMap(rt, buyerAuth.token(), "payment.create",
                                new PaymentCreateRequestDTO(wxOrd.id(), "WECHAT"));
                        String payWxId = (String) payWx.get("id");
                        invokeHttpRaw(rt, "POST", "/api/wechat/prepay", buyerAuth.token(), null,
                                Map.of("paymentId", payWxId));
                        invokeHttpRaw(rt, "POST", "/api/wechat/simulator/pay", buyerAuth.token(), null,
                                Map.of("paymentId", payWxId, "outcome", "SUCCESS"));

                        Evidence asImg2 = invokeAs(rt, buyerAuth.token(), "evidence.upload",
                                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "AFTERSALES"),
                                Evidence.class);
                        var asWx = invokeOkMap(rt, buyerAuth.token(), "aftersales.open",
                                new AfterSalesOpenRequestDTO(wxOrd.id(), "REFUND_ONLY",
                                        Map.of(wxOrd.lines().get(0).lineId(), 1), false, "微信退",
                                        List.of(asImg2.id())));
                        invokeOk(rt, sellerAuth.token(), "aftersales.review",
                                new AfterSalesReviewRequestDTO((String) asWx.get("id"), true, "同意"));
                        var refWx = invokeOkMap(rt, finMakerAuth.token(), "refund.request",
                                new AfterSalesIdRequestDTO((String) asWx.get("id")));
                        String refWxId = (String) refWx.get("id");

                        // Mark refWx as ABNORMAL via domain state transition to simulate WeChat bank-card failure
                        rt.support.uow.transact(tx -> {
                            var cur = tx.getForUpdate(RefundOrder.class, refWxId);
                            var auth = cur.authorize(finCheckerAuth.userId(), rt.support.now());
                            tx.save(auth, cur.version());
                            var abn = auth.abnormal();
                            tx.save(abn, auth.version());
                            return null;
                        });

                        Instant refNow = rt.support.now();
                        CyclicBarrier rfBarrier = new CyclicBarrier(2);
                        Future<HttpOutcome> wxAbnResolve = executor.submit(() -> {
                            rfBarrier.await(10, TimeUnit.SECONDS);
                            return invokeHttpRaw(rt, "POST", "/api/wechat/refund-abnormal-resolve",
                                    finCheckerAuth.token(), "idem_" + UUID.randomUUID(),
                                    new AbnormalRefundResolutionRequestDTO(
                                            refWxId, "  cmb-rf-conc-" + idx + "  ", amt, refNow));
                        });
                        Future<HttpOutcome> bankConfirm = executor.submit(() -> {
                            rfBarrier.await(10, TimeUnit.SECONDS);
                            return invokeCmdRaw(rt, finCheckerAuth.token(), "refund.confirm",
                                    new RefundConfirmRequestDTO(refBankId, "CMB-RF-CONC-" + idx, amt, refNow));
                        });
                        HttpOutcome outWx = wxAbnResolve.get(20, TimeUnit.SECONDS);
                        HttpOutcome outBnk = bankConfirm.get(20, TimeUnit.SECONDS);
                        int rfOk = (outWx.status() == 200 ? 1 : 0) + (outBnk.status() == 200 ? 1 : 0);
                        assertEquals(1, rfOk,
                                "Same bank wire receipt cannot settle both WeChat abnormal refund and BANK refund: "
                                        + outWx + " vs " + outBnk);
                        HttpOutcome rfLoser = outWx.status() == 200 ? outBnk : outWx;
                        assertEquals("UNIQUE_CLAIM_CONFLICT", rfLoser.code(), rfLoser.body());
                    }

                    // 4. Late arrival on CLOSING order releases StockReservation immediately in MySQL
                    int availBefore = rt.support.uow
                            .readOnly(tx -> tx.get(InventoryItem.class, offer.id()).available());
                    TradeOrderResponseDTO lateOrd = placeOrder(rt, buyerAuth.token(), offer.id(), 3);
                    var latePay = invokeAs(rt, buyerAuth.token(), "payment.create",
                            new PaymentCreateRequestDTO(lateOrd.id(), "TEST"), PaymentOrder.class);
                    invokeOk(rt, buyerAuth.token(), "order.cancel", new OrderIdRequestDTO(lateOrd.id()));
                    // Backdate expiresAt in DB so testConfirm triggers late PAYMENT_EXCEPTION while hold is still RESERVED
                    rt.support.uow.transact(tx -> {
                        var cur = tx.getForUpdate(TradeOrder.class, lateOrd.id());
                        tx.save(new TradeOrder(cur.id(), cur.version() + 1, cur.ownerId(), cur.merchantId(),
                                cur.scene(), cur.lines(), cur.goodsCents(), cur.freightCents(), cur.totalCents(),
                                cur.delivery(), cur.payeeRef(), cur.state(), cur.paymentState(), cur.shipped(),
                                cur.received(), cur.refundBudget(), cur.createdAt().minusSeconds(3600),
                                rt.support.now().minusSeconds(10), cur.sellerType()), cur.version());
                        return null;
                    });
                    invokeOk(rt, finMakerAuth.token(), "payment.testConfirm",
                            new TestPaymentRequestDTO(latePay.id(), latePay.amountCents(), latePay.payeeRef(),
                                    "TX-MYSQL-LATE-REL"));
                    assertEquals("PAYMENT_EXCEPTION",
                            rt.support.uow.readOnly(tx -> tx.get(TradeOrder.class, lateOrd.id()).state()));
                    assertEquals("RELEASED",
                            rt.support.uow.readOnly(tx -> tx.get(StockReservation.class, lateOrd.id()).state()));
                    int availAfter = rt.support.uow
                            .readOnly(tx -> tx.get(InventoryItem.class, offer.id()).available());
                    assertEquals(availBefore, availAfter);
                }
            } finally {
                dropDatabaseQuietly(adminConn, testDb);
            }
        } finally {
            executor.shutdownNow();
            deleteDirQuietly(workDir);
        }
    }

    private static TradeOrderResponseDTO placeOrder(RuntimeWiring rt, String buyerToken, String listingId, int qty) {
        var preview = new Commands.Preview(List.of(new Commands.Selection(listingId, qty, "")),
                new Delivery("SHIP", "收货人", "13800138001", "杭州市西湖区88号"));
        CheckoutPreviewResponseDTO q = invokeAs(rt, buyerToken, "checkout.preview",
                preview,
                CheckoutPreviewResponseDTO.class);
        return invokeAs(rt, buyerToken, "order.place",
                new Commands.PlaceOrder(preview.selections(), preview.delivery(), preview.pickupPointId(),
                        preview.fromCart(), q.totalCents()),
                TradeOrderResponseDTO.class);
    }

    private static HttpOutcome invokeCmdRaw(RuntimeWiring rt, String bearerToken, String cmdName, Object payload) {
        return invokeHttpRaw(rt, "POST", "/api/commands/" + cmdName, bearerToken, "idem_" + UUID.randomUUID(), payload);
    }

    private static HttpOutcome invokeHttpRaw(
            RuntimeWiring rt, String method, String path, String bearerToken, String idemKey, Object payload) {
        var headers = new LinkedHashMap<String, String>();
        headers.put("authorization", "Bearer " + bearerToken);
        if (idemKey != null) {
            headers.put("idempotency-key", idemKey);
        }
        var res = MockMvcApiDriver.forRuntime(rt).send(
                method,
                path,
                Map.of(),
                headers,
                payload == null ? "" : rt.support.codec.encode(payload),
                "127.0.0.1");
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
    private static Map<String, Object> invokeOkMap(
            RuntimeWiring rt, String bearerToken, String cmdName, Object payload) {
        return (Map<String, Object>) invokeOk(rt, bearerToken, cmdName, payload);
    }

    @SuppressWarnings("unchecked")
    private static Object invokeOk(RuntimeWiring rt, String bearerToken, String cmdName, Object payload) {
        HttpOutcome out = invokeCmdRaw(rt, bearerToken, cmdName, payload);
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
        env.put("PICKUP_SECRET", "pr03-it-pickup-secret-not-for-prod-0123456789abcdef");
        env.put("BANK_TRANSFER_ENABLED", "true");
        env.put("TEST_PAYMENTS_ENABLED", "true");
        env.put("WECHAT_PAY_SIMULATOR_ENABLED", "true");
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
