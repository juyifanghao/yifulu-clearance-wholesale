package com.yifulu.market;

import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantStatusReasonRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.verification.MockMvcApiDriver;
import com.yifulu.market.cases.identity.AuthorizationCases;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.WechatIdentityPort;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * PR-BIZ-01 Real MySQL 8 Multi-Connection CyclicBarrier Concurrency IT:
 * 1. Concurrent ListingLifecycleCases.suspendListing vs CheckoutCases.place (and reprice vs suspendListing)
 *    under READ COMMITTED -> zero deadlocks and strict stock/listing linearizability.
 * 2. Concurrent MerchantOnboardingCases.suspendMerchant (batch catalog_projection update) vs multi-SKU checkout.place
 *    -> deterministic ascending listing_id lock order, zero deadlocks.
 * 3. Concurrent IdentityCases.wechat first-login for the same new openId synchronized on real unique_claim INSERT
 *    -> both callers succeed with distinct tokens bound to the single persisted UserAccount.
 */
class Phase2Pr01ConcurrencyIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");
    private static final String PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    private static final String USER_PASS = "Pr01#MemberPassw0rd_2026!";

    private record HttpOutcome(int status, String code, String body) {}

    @Test
    void listingLifecycleCheckoutMerchantProjectionAndWechatLoginSerializeCleanlyOnMySql() throws Exception {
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
        String testDb = "yifulu_pr01_conc_" + suffix + "_test";
        String testJdbcUrl = prefixUrl + testDb + querySuffix;

        Path workDir = Files.createTempDirectory("yifulu-pr01-it-");
        Path dataDir = workDir.resolve("data");
        ExecutorService executor = Executors.newFixedThreadPool(12);
        CyclicBarrier wechatClaimBarrier = new CyclicBarrier(2);
        ThreadLocal<Boolean> watchWechatClaim = ThreadLocal.withInitial(() -> false);

        try (Connection adminConn = DriverManager.getConnection(baseJdbcUrl, user, password)) {
            recreateDatabase(adminConn, testDb);
            try (HikariDataSource rawPool = pool(testJdbcUrl, user, password)) {
                MarketFlywayMigrator.migrateRelationalV2(rawPool, DiagnosticLogPort.NOOP, "classpath:db/migration-v2");
                DataSource barrierDs = wrapWechatClaimBarrier(rawPool, watchWechatClaim, wechatClaimBarrier);

                String adminLogin = "pr01_admin_" + suffix;
                String adminPass = "Pr01#StrongAdminPass_2026!";
                var env = runtimeEnv(testJdbcUrl, user, password, dataDir, adminLogin, adminPass);

                try (var rt = new RuntimeWiring(
                        env,
                        barrierDs,
                        null,
                        null,
                        RelationalEngineFactory.createUnitOfWork(barrierDs, env),
                        null)) {
                    var adminAuth = rt.identity.login(adminLogin, adminPass);
                    var sellerAuth = rt.identity.register("pr01_seller_" + suffix, USER_PASS);
                    var reviewerAuth = rt.identity.register("pr01_reviewer_" + suffix, USER_PASS);
                    var buyerAuth = rt.identity.register("pr01_buyer_" + suffix, USER_PASS);

                    invokeOk(rt, adminAuth.token(), "platform.roles",
                            new RoleChangeRequestDTO(reviewerAuth.userId(), Set.of("REVIEWER")));

                    Evidence sellerQual = invokeAs(rt, sellerAuth.token(), "evidence.upload",
                            new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"),
                            Evidence.class);
                    Merchant mer = invokeAs(rt, sellerAuth.token(), "merchant.apply",
                            new MerchantApplyRequestDTO("PR01并发锁序商行", sellerQual.id(), Set.of("GENERAL")),
                            Merchant.class);
                    invokeOk(rt, reviewerAuth.token(), "merchant.review",
                            new Commands.MerchantReview(mer.id(), true, "审核通过", "payee-pr01-self", "SELF_OPERATED"));
                    Evidence prodImg = invokeAs(rt, sellerAuth.token(), "evidence.upload",
                            new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "PRODUCT"), Evidence.class);

                    // 1. 12 rounds of CyclicBarrier: suspendListing vs order.place on separate MySQL connections
                    for (int round = 0; round < 12; round++) {
                        WholesaleOffer offer = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                                new Commands.WholesaleCreate(
                                        mer.id(), "spu-pr01-" + round, "sku-pr01-" + round, "并发商品" + round,
                                        "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                                        Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 10),
                                WholesaleOffer.class);
                        invokeOk(rt, reviewerAuth.token(), "listing.review",
                                new ListingReviewRequestDTO(offer.id(), offer.version(), true, "通过"));

                        CheckoutQuote quote = invokeAs(rt, buyerAuth.token(), "checkout.preview",
                                new Commands.Preview(List.of(new Commands.Selection(offer.id(), 3, "")),
                                        new Delivery("SHIP", "收货人", "13800138001", "杭州市滨江区1号")),
                                CheckoutQuote.class);

                        CyclicBarrier barrier = new CyclicBarrier(2);
                        Future<HttpOutcome> placeFuture = executor.submit(() -> {
                            barrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, buyerAuth.token(), "order.place",
                                    Commands.PlaceOrder.fromQuote(quote));
                        });
                        Future<HttpOutcome> suspendFuture = executor.submit(() -> {
                            barrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, sellerAuth.token(), "listing.suspend",
                                    new ListingSuspendRequestDTO(offer.id(), "并发下架"));
                        });

                        HttpOutcome placeOut = placeFuture.get(20, TimeUnit.SECONDS);
                        HttpOutcome suspendOut = suspendFuture.get(20, TimeUnit.SECONDS);
                        assertEquals(200, suspendOut.status(), suspendOut.body());
                        WholesaleOffer finalOffer = rt.support.uow
                                .readOnly(tx -> tx.get(WholesaleOffer.class, offer.id()));
                        InventoryItem finalStock = rt.support.uow
                                .readOnly(tx -> tx.get(InventoryItem.class, offer.id()));
                        assertEquals("SUSPENDED", finalOffer.state());
                        if (placeOut.status() == 200) {
                            assertEquals(3, finalStock.reserved());
                            assertEquals(7, finalStock.available());
                        } else {
                            assertTrue(
                                    Set.of("LISTING_NOT_PUBLISHED", "CHECKOUT_CHANGED_REPREVIEW")
                                            .contains(placeOut.code()),
                                    "Unexpected place rejection code: " + placeOut);
                            assertEquals(0, finalStock.reserved());
                            assertEquals(10, finalStock.available());
                        }
                    }

                    // 1B. 6 rounds of CyclicBarrier: reprice vs suspendListing on separate MySQL connections
                    for (int round = 0; round < 6; round++) {
                        WholesaleOffer reprOffer = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                                new Commands.WholesaleCreate(
                                        mer.id(), "spu-repr-" + round, "sku-repr-" + round, "调价并发" + round,
                                        "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 1000)), "",
                                        Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 10),
                                WholesaleOffer.class);
                        Listing reviewedOffer = invokeAs(rt, reviewerAuth.token(), "listing.review",
                                new ListingReviewRequestDTO(reprOffer.id(), reprOffer.version(), true, "通过"),
                                Listing.class);

                        CyclicBarrier reprBarrier = new CyclicBarrier(2);
                        Future<HttpOutcome> reprFuture = executor.submit(() -> {
                            reprBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, sellerAuth.token(), "wholesale.reprice",
                                    new Commands.Reprice(reprOffer.id(), reviewedOffer.version(), 2, 1,
                                            List.of(new WholesaleOffer.Tier(1, 950))));
                        });
                        Future<HttpOutcome> suspFuture = executor.submit(() -> {
                            reprBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, sellerAuth.token(), "listing.suspend",
                                    new ListingSuspendRequestDTO(reprOffer.id(), "并发调价与下架"));
                        });
                        HttpOutcome reprOut = reprFuture.get(20, TimeUnit.SECONDS);
                        HttpOutcome suspOut = suspFuture.get(20, TimeUnit.SECONDS);
                        boolean repriceWonReview = reprOut.status() == 200
                                && "INVALID_LISTING_STATE".equals(suspOut.code());
                        boolean selfOpRepriceThenSuspend = reprOut.status() == 200
                                && suspOut.status() == 200;
                        boolean suspendWon = suspOut.status() == 200
                                && "VERSION_CONFLICT".equals(reprOut.code());
                        assertTrue(repriceWonReview || selfOpRepriceThenSuspend || suspendWon,
                                "Unexpected reprice vs suspend outcome: reprice=" + reprOut + ", suspend=" + suspOut);
                        WholesaleOffer finalReprOffer = rt.support.uow
                                .readOnly(tx -> tx.get(WholesaleOffer.class, reprOffer.id()));
                        if (selfOpRepriceThenSuspend) {
                            assertEquals("SUSPENDED", finalReprOffer.state());
                            assertEquals(reviewedOffer.version() + 2, finalReprOffer.version());
                            assertEquals(2, finalReprOffer.minOrderQty());
                            assertEquals(950L, finalReprOffer.tiers().get(0).unitPriceCents());
                        } else if (suspendWon) {
                            assertEquals("SUSPENDED", finalReprOffer.state());
                            assertEquals(reviewedOffer.version() + 1, finalReprOffer.version());
                        }
                    }

                    // 2. Heterogeneous SPU/state multi-SKU order.place vs suspendMerchant across 6 rounds
                    List<Commands.Selection> multiSelections = new ArrayList<>();
                    for (int idx = 0; idx < 8; idx++) {
                        String inverseSpu = "spu-rev-" + (char) ('Z' - idx);
                        WholesaleOffer itemOffer = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                                new Commands.WholesaleCreate(
                                        mer.id(), inverseSpu, "sku-multi-" + idx, "逆序SPU商品" + idx,
                                        "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 500)), "",
                                        Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 50),
                                WholesaleOffer.class);
                        invokeOk(rt, reviewerAuth.token(), "listing.review",
                                new ListingReviewRequestDTO(itemOffer.id(), itemOffer.version(), true, "通过"));
                        multiSelections.add(new Commands.Selection(itemOffer.id(), 1, ""));
                        // Interleave PENDING_REVIEW sibling offers to scramble secondary index order vs listing_id ASC
                        invokeOk(rt, sellerAuth.token(), "wholesale.create",
                                new Commands.WholesaleCreate(
                                        mer.id(), inverseSpu, "sku-pend-" + idx, "待审干扰行" + idx,
                                        "GENERAL", "件", 1, 1, List.of(new WholesaleOffer.Tier(1, 600)), "",
                                        Set.of(DeliveryMethod.SHIP), 0, "desc", List.of(prodImg.id()), 10));
                    }
                    for (int mRound = 0; mRound < 6; mRound++) {
                        final int roundIdx = mRound;
                        CheckoutQuote multiQuote = invokeAs(rt, buyerAuth.token(), "checkout.preview",
                                new Commands.Preview(multiSelections,
                                        new Delivery("SHIP", "收货人", "13800138001", "杭州市滨江区2号")),
                                CheckoutQuote.class);

                        CyclicBarrier merBarrier = new CyclicBarrier(2);
                        Future<HttpOutcome> multiPlace = executor.submit(() -> {
                            merBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, buyerAuth.token(), "order.place",
                                    Commands.PlaceOrder.fromQuote(multiQuote));
                        });
                        Future<HttpOutcome> merSuspend = executor.submit(() -> {
                            merBarrier.await(10, TimeUnit.SECONDS);
                            return invokeRaw(rt, reviewerAuth.token(), "merchant.suspend",
                                    new MerchantStatusReasonRequestDTO(mer.id(), "并发冻结商家" + roundIdx));
                        });
                        HttpOutcome multiPlaceOut = multiPlace.get(20, TimeUnit.SECONDS);
                        HttpOutcome merSuspendOut = merSuspend.get(20, TimeUnit.SECONDS);
                        assertEquals(200, merSuspendOut.status(), merSuspendOut.body());
                        assertTrue(
                                multiPlaceOut.status() == 200
                                        || Set.of("MERCHANT_NOT_ACTIVE", "CHECKOUT_CHANGED_REPREVIEW")
                                                .contains(multiPlaceOut.code()),
                                "Unexpected multiPlace outcome: " + multiPlaceOut);
                        invokeOk(rt, reviewerAuth.token(), "merchant.restore",
                                new MerchantStatusReasonRequestDTO(mer.id(), "恢复商家" + mRound));
                    }

                    // 3. Real two-connection CyclicBarrier on IdentityCases.wechat first login for identical openId
                    String sharedOpenId = "wx_openid_pr01_" + suffix;
                    IdentityCases wxIdentity = new IdentityCases(
                            rt.support,
                            new WechatIdentityPort() {
                                @Override
                                public boolean configured() {
                                    return true;
                                }
                                @Override
                                public String exchangeCode(String code) {
                                    return sharedOpenId;
                                }
                            },
                            new AuthorizationCases(rt.support));

                    Future<IdentityCases.LoginResult> loginA = executor.submit(() -> {
                        watchWechatClaim.set(true);
                        try {
                            return wxIdentity.wechat("code_A");
                        } finally {
                            watchWechatClaim.set(false);
                        }
                    });
                    Future<IdentityCases.LoginResult> loginB = executor.submit(() -> {
                        watchWechatClaim.set(true);
                        try {
                            return wxIdentity.wechat("code_B");
                        } finally {
                            watchWechatClaim.set(false);
                        }
                    });
                    IdentityCases.LoginResult resA = loginA.get(20, TimeUnit.SECONDS);
                    IdentityCases.LoginResult resB = loginB.get(20, TimeUnit.SECONDS);
                    assertEquals(resA.userId(), resB.userId());
                    assertEquals(resA.userId(), rt.identity.authenticate(resA.token()).userId());
                    assertEquals(resB.userId(), rt.identity.authenticate(resB.token()).userId());
                }
            } finally {
                dropDatabaseQuietly(adminConn, testDb);
            }
        } finally {
            executor.shutdownNow();
            deleteDirQuietly(workDir);
        }
    }

    private static DataSource wrapWechatClaimBarrier(
            DataSource raw, ThreadLocal<Boolean> watchThread, CyclicBarrier barrier) {
        return (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    try {
                        Object out = method.invoke(raw, args);
                        if ("getConnection".equals(method.getName()) && out instanceof Connection conn) {
                            return wrapConn(conn, watchThread, barrier);
                        }
                        return out;
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
    }

    private static Connection wrapConn(Connection raw, ThreadLocal<Boolean> watchThread, CyclicBarrier barrier) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    try {
                        Object out = method.invoke(raw, args);
                        if ("prepareStatement".equals(method.getName())
                                && args != null && args.length > 0 && args[0] instanceof String sql
                                && sql.contains("INSERT INTO user_account")
                                && out instanceof PreparedStatement ps) {
                            return wrapClaimStmt(ps, watchThread, barrier);
                        }
                        return out;
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
    }

    private static PreparedStatement wrapClaimStmt(
            PreparedStatement raw, ThreadLocal<Boolean> watchThread, CyclicBarrier barrier) {
        return (PreparedStatement) Proxy.newProxyInstance(
                PreparedStatement.class.getClassLoader(),
                new Class<?>[]{PreparedStatement.class},
                (proxy, method, args) -> {
                    try {
                        if ("executeUpdate".equals(method.getName())
                                && Boolean.TRUE.equals(watchThread.get())) {
                            barrier.await(10, TimeUnit.SECONDS);
                        }
                        return method.invoke(raw, args);
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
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
        env.put("PICKUP_SECRET", "pr01-it-pickup-secret-not-for-prod-0123456789abcdef");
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
            walk.sorted(java.util.Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }
}
