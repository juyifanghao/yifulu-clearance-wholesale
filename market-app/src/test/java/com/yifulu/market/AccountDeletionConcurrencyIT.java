package com.yifulu.market;
import com.yifulu.market.api.dto.aftersales.AfterSalesOpenRequestDTO;
import com.yifulu.market.api.dto.cart.CartChangeRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.identity.AccountDeleteRequestDTO;
import com.yifulu.market.api.dto.identity.RoleChangeRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantApplyRequestDTO;
import com.yifulu.market.api.dto.merchant.MerchantResubmitRequestDTO;
import com.yifulu.market.api.dto.operations.EvidenceUploadRequestDTO;
import com.yifulu.market.api.dto.payment.BankClaimRequestDTO;
import com.yifulu.market.api.dto.payment.CloseUnpaidRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceProfileSaveRequestDTO;
import com.yifulu.market.api.dto.payment.InvoiceRequestCreateRequestDTO;
import com.yifulu.market.api.dto.payment.PaymentCreateRequestDTO;
import com.yifulu.market.api.dto.payment.TestPaymentRequestDTO;
import com.yifulu.market.api.dto.trade.AppointmentCreateRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerAddressSaveRequestDTO;
import com.yifulu.market.api.dto.trade.BuyerFavoriteToggleRequestDTO;
import com.yifulu.market.api.dto.trade.OrderIdRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteIssueRequestDTO;
import com.yifulu.market.api.dto.trade.QuoteRequestDTO;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.app.spring.RelationalEngineFactory;
import com.yifulu.market.verification.MockMvcApiDriver;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceProfile;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.CheckoutQuote;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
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
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * PR #57 (P0-02) Real MySQL 8 Two-Transaction Barrier Concurrency IT:
 * Verifies per-user UserAccount FOR UPDATE lifecycle mutex between identity.deleteAccount
 * and obligation-creating / PII-mutating commands under MySQL 8 READ COMMITTED,
 * plus multi-buyer non-contention and zero-deadlock throughput.
 */
class AccountDeletionConcurrencyIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");
    private static final String PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    private static final String USER_PASS = "Pr57#MemberPassw0rd_2026!";
    private static final ThreadLocal<TxHook> TX_HOOK = new ThreadLocal<>();
    private static volatile String activeTestSchema;

    private static final class TxHook {
        final Runnable afterDeleteObligationScan;
        final Runnable beforeUserForUpdate;
        final Runnable beforeCommit;
        final AtomicBoolean scanFired = new AtomicBoolean(false);
        final AtomicBoolean lockFired = new AtomicBoolean(false);
        final AtomicBoolean commitFired = new AtomicBoolean(false);

        TxHook(Runnable afterDeleteObligationScan, Runnable beforeUserForUpdate, Runnable beforeCommit) {
            this.afterDeleteObligationScan = afterDeleteObligationScan;
            this.beforeUserForUpdate = beforeUserForUpdate;
            this.beforeCommit = beforeCommit;
        }
    }

    private record HttpOutcome(int status, String code, String body) {}

    @Test
    void accountDeletionSerializesCleanlyWithAllObligationPathsAndMultiBuyerCheckout() throws Exception {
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
        String testDb = "yifulu_pr57_mutex_" + suffix + "_test";
        String testJdbcUrl = prefixUrl + testDb + querySuffix;

        Path workDir = Files.createTempDirectory("yifulu-pr57-it-");
        Path dataDir = workDir.resolve("data");
        ExecutorService executor = Executors.newFixedThreadPool(12);

        try (Connection adminConn = DriverManager.getConnection(baseJdbcUrl, user, password)) {
            recreateDatabase(adminConn, testDb);
            activeTestSchema = testDb;
            try {
                try (HikariDataSource rawPool = pool(testJdbcUrl, user, password)) {
                    MarketFlywayMigrator.migrateRelationalV2(rawPool, DiagnosticLogPort.NOOP,
                            "classpath:db/migration-v2");
                    DataSource hookedDs = wrapDataSource(rawPool);

                    String adminLogin = "pr57_admin_" + suffix;
                    String adminPass = "Pr57#StrongAdminPass_2026!";
                    var env = runtimeEnv(testJdbcUrl, user, password, dataDir, adminLogin, adminPass);

                    try (var rt = new RuntimeWiring(
                            env,
                            hookedDs,
                            null,
                            null,
                            RelationalEngineFactory.createUnitOfWork(hookedDs, env),
                            null)) {
                        var adminAuth = rt.identity.login(adminLogin, adminPass);
                        var sellerAuth = rt.identity.register("pr57_seller_" + suffix, USER_PASS);
                        var financeAuth = rt.identity.register("pr57_finance_" + suffix, USER_PASS);
                        var reviewerAuth = rt.identity.register("pr57_reviewer_" + suffix, USER_PASS);

                        invokeOk(rt, adminAuth.token(), "platform.roles",
                                new RoleChangeRequestDTO(financeAuth.userId(), Set.of("FINANCE")));
                        invokeOk(rt, adminAuth.token(), "platform.roles",
                                new RoleChangeRequestDTO(reviewerAuth.userId(), Set.of("REVIEWER")));

                        // Self-operated merchant so invoice.request + wholesale + clearance are all supported
                        Evidence sellerQual = invokeAs(rt, sellerAuth.token(), "evidence.upload",
                                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"),
                                Evidence.class);
                        Merchant mer = invokeAs(rt, sellerAuth.token(), "merchant.apply",
                                new MerchantApplyRequestDTO("PR57并发互斥自营商行", sellerQual.id(),
                                        Set.of("GENERAL", "EQUIPMENT")),
                                Merchant.class);
                        invokeOk(rt, reviewerAuth.token(), "merchant.review",
                                new Commands.MerchantReview(mer.id(), true, "审核通过", "payee-pr57-self",
                                        "SELF_OPERATED"));

                        Evidence prodImg = invokeAs(rt, sellerAuth.token(), "evidence.upload",
                                new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "PRODUCT"), Evidence.class);
                        WholesaleOffer offer = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                                new Commands.WholesaleCreate(
                                        mer.id(), "spu-pr57", "sku-pr57-main", "PR57高并发测试周转箱", "GENERAL", "件", 1, 1,
                                        List.of(new WholesaleOffer.Tier(1, 2000)), "", Set.of(DeliveryMethod.SHIP), 0,
                                        "规格说明", List.of(prodImg.id()), 100),
                                WholesaleOffer.class);
                        invokeOk(rt, reviewerAuth.token(), "listing.review",
                                new ListingReviewRequestDTO(offer.id(), offer.version(), true, "上架通过"));

                        ClearanceLot lot = invokeAs(rt, sellerAuth.token(), "clearance.create",
                                new Commands.ClearanceCreate(
                                        mer.id(), "PR57可议价清仓设备", "EQUIPMENT", "PIECE",
                                        List.of(new ClearanceLot.AssetLine("asset-pr57-1", "立式冷柜", 10, "台")),
                                        15000, true,
                                        new Disclosure("USED_EQUIPMENT", "轻微划痕", 2023, "杭州仓", List.of(prodImg.id()),
                                                "现场验货", "按平台规则", "v1"),
                                        Set.of(DeliveryMethod.SHIP), 0,
                                        rt.support.now().plus(Duration.ofDays(5))),
                                ClearanceLot.class);
                        invokeOk(rt, reviewerAuth.token(), "listing.review",
                                new ListingReviewRequestDTO(lot.id(), lot.version(), true, "清仓上架通过"));

                        // =========================================================================
                        // 1A. Barrier Test: deleteAccount (T1 wins) vs order.place (T2 blocked)
                        // =========================================================================
                        {
                            var buyer = rt.identity.register("pr57_ord_a_" + suffix, USER_PASS);
                            CheckoutQuote quote = invokeAs(rt, buyer.token(), "checkout.preview",
                                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 3, "")),
                                            shipDelivery()),
                                    CheckoutQuote.class);
                            int availBefore = rt.support.uow
                                    .readOnly(tx -> tx.get(InventoryItem.class, offer.id()).available());
                            int reservedBefore = rt.support.uow
                                    .readOnly(tx -> tx.get(InventoryItem.class, offer.id()).reserved());

                            var pair = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyer.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, buyer.token(), "order.place",
                                            Commands.PlaceOrder.fromQuote(quote)));

                            assertEquals(200, pair.deleteOutcome.status(), pair.deleteOutcome.body());
                            assertEquals(403, pair.competingOutcome.status(), pair.competingOutcome.body());
                            assertEquals("ACCOUNT_DISABLED", pair.competingOutcome.code());

                            UserAccount storedUser = rt.support.uow
                                    .readOnly(tx -> tx.get(UserAccount.class, buyer.userId()));
                            assertFalse(storedUser.enabled());
                            assertEquals(0, queryOwned(rt, TradeOrder.class, buyer.userId()).size(),
                                    "Deleted user must have 0 TradeOrder rows");
                            assertEquals(0, queryOwned(rt, StockReservation.class, buyer.userId()).size(),
                                    "Deleted user must have 0 StockReservation rows");
                            InventoryItem stockAfter = rt.support.uow
                                    .readOnly(tx -> tx.get(InventoryItem.class, offer.id()));
                            assertEquals(availBefore, stockAfter.available());
                            assertEquals(reservedBefore, stockAfter.reserved());
                        }

                        // =========================================================================
                        // 1B. Barrier Test: order.place (T2 wins) vs deleteAccount (T1 blocked)
                        // =========================================================================
                        {
                            var buyer = rt.identity.register("pr57_ord_b_" + suffix, USER_PASS);
                            CheckoutQuote quote = invokeAs(rt, buyer.token(), "checkout.preview",
                                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 2, "")),
                                            shipDelivery()),
                                    CheckoutQuote.class);

                            var pair = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyer.token(), "order.place",
                                            Commands.PlaceOrder.fromQuote(quote)),
                                    () -> invokeRaw(rt, buyer.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));

                            assertEquals(200, pair.competingOutcome.status(), pair.competingOutcome.body());
                            assertEquals(409, pair.deleteOutcome.status(), pair.deleteOutcome.body());
                            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pair.deleteOutcome.code());

                            UserAccount storedUser = rt.support.uow
                                    .readOnly(tx -> tx.get(UserAccount.class, buyer.userId()));
                            assertTrue(storedUser.enabled(), "UserAccount must remain enabled when order.place wins");
                            var orders = queryOwned(rt, TradeOrder.class, buyer.userId());
                            assertEquals(1, orders.size());
                            assertEquals("PENDING_PAYMENT", orders.get(0).state());
                        }

                        // =========================================================================
                        // 2A & 2B. Barrier Test: deleteAccount vs aftersales.open on COMPLETED order
                        // =========================================================================
                        {
                            var buyerA = rt.identity.register("pr57_af_a_" + suffix, USER_PASS);
                            TradeOrder completedA = createCompletedOrder(rt, buyerA.token(), sellerAuth.token(),
                                    financeAuth.token(), offer.id(), 2);
                            Evidence afEvA = invokeAs(rt, buyerA.token(), "evidence.upload",
                                    new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "AFTERSALES"),
                                    Evidence.class);
                            String lineIdA = completedA.lines().get(0).lineId();

                            var pairA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyerA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, buyerA.token(), "aftersales.open",
                                            new AfterSalesOpenRequestDTO(completedA.id(), "REFUND_ONLY",
                                                    Map.of(lineIdA, 1), false, "并发售后A", List.of(afEvA.id()))));

                            assertEquals(200, pairA.deleteOutcome.status(), pairA.deleteOutcome.body());
                            assertEquals(403, pairA.competingOutcome.status(), pairA.competingOutcome.body());
                            assertEquals("ACCOUNT_DISABLED", pairA.competingOutcome.code());
                            assertEquals(0, queryOwned(rt, AfterSalesCase.class, buyerA.userId()).size());
                            long heldA = rt.support.uow.readOnly(
                                    tx -> tx.get(TradeOrder.class, completedA.id()).refundBudget().held());
                            assertEquals(0L, heldA);

                            var buyerB = rt.identity.register("pr57_af_b_" + suffix, USER_PASS);
                            TradeOrder completedB = createCompletedOrder(rt, buyerB.token(), sellerAuth.token(),
                                    financeAuth.token(), offer.id(), 2);
                            Evidence afEvB = invokeAs(rt, buyerB.token(), "evidence.upload",
                                    new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "AFTERSALES"),
                                    Evidence.class);
                            String lineIdB = completedB.lines().get(0).lineId();

                            var pairB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyerB.token(), "aftersales.open",
                                            new AfterSalesOpenRequestDTO(completedB.id(), "REFUND_ONLY",
                                                    Map.of(lineIdB, 1), false, "并发售后B", List.of(afEvB.id()))),
                                    () -> invokeRaw(rt, buyerB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));

                            assertEquals(200, pairB.competingOutcome.status(), pairB.competingOutcome.body());
                            assertEquals(409, pairB.deleteOutcome.status(), pairB.deleteOutcome.body());
                            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pairB.deleteOutcome.code());
                            assertTrue(rt.support.uow.readOnly(tx -> tx.get(UserAccount.class, buyerB.userId()))
                                    .enabled());
                            assertEquals(1, queryOwned(rt, AfterSalesCase.class, buyerB.userId()).size());
                        }

                        // =========================================================================
                        // 3A & 3B. Barrier Test: deleteAccount vs invoice.request & invoice.profileSave
                        // =========================================================================
                        {
                            var buyerInvA = rt.identity.register("pr57_inv_a_" + suffix, USER_PASS);
                            TradeOrder completedInvA = createCompletedOrder(rt, buyerInvA.token(), sellerAuth.token(),
                                    financeAuth.token(), offer.id(), 2);
                            InvoiceProfile profA = invokeAs(rt, buyerInvA.token(), "invoice.profileSave",
                                    new InvoiceProfileSaveRequestDTO(null, "NORMAL", "ENTERPRISE", "PR57发票抬头A",
                                            "91330100MA27A0001X", "a@pr57.cn", "", "", "", ""),
                                    InvoiceProfile.class);

                            var pairInvA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyerInvA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, buyerInvA.token(), "invoice.request",
                                            InvoiceRequestCreateRequestDTO.fromProfile(completedInvA.id(),
                                                    profA.id())));

                            assertEquals(200, pairInvA.deleteOutcome.status(), pairInvA.deleteOutcome.body());
                            assertEquals(403, pairInvA.competingOutcome.status(), pairInvA.competingOutcome.body());
                            assertEquals("ACCOUNT_DISABLED", pairInvA.competingOutcome.code());
                            assertEquals(0, queryOwned(rt, InvoiceRequest.class, buyerInvA.userId()).size());
                            assertEquals("DELETED", rt.support.uow.readOnly(
                                    tx -> tx.get(InvoiceProfile.class, profA.id())).state());

                            var buyerInvB = rt.identity.register("pr57_inv_b_" + suffix, USER_PASS);
                            TradeOrder completedInvB = createCompletedOrder(rt, buyerInvB.token(), sellerAuth.token(),
                                    financeAuth.token(), offer.id(), 2);
                            InvoiceProfile profB = invokeAs(rt, buyerInvB.token(), "invoice.profileSave",
                                    new InvoiceProfileSaveRequestDTO(null, "NORMAL", "ENTERPRISE", "PR57发票抬头B",
                                            "91330100MA27B0002X", "b@pr57.cn", "", "", "", ""),
                                    InvoiceProfile.class);

                            var pairInvB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyerInvB.token(), "invoice.request",
                                            InvoiceRequestCreateRequestDTO.fromProfile(completedInvB.id(),
                                                    profB.id())),
                                    () -> invokeRaw(rt, buyerInvB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));

                            assertEquals(200, pairInvB.competingOutcome.status(), pairInvB.competingOutcome.body());
                            assertEquals(409, pairInvB.deleteOutcome.status(), pairInvB.deleteOutcome.body());
                            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pairInvB.deleteOutcome.code());
                            assertTrue(
                                    rt.support.uow.readOnly(tx -> tx.get(UserAccount.class, buyerInvB.userId()))
                                            .enabled());

                            // invoice.profileSave vs deleteAccount: BOTH orderings must leave 0 ACTIVE PII InvoiceProfiles!
                            var buyerProfA = rt.identity.register("pr57_prof_a_" + suffix, USER_PASS);
                            var pairProfA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyerProfA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, buyerProfA.token(), "invoice.profileSave",
                                            new InvoiceProfileSaveRequestDTO(null, "NORMAL", "ENTERPRISE",
                                                    "并发孤儿抬头A",
                                                    "91330100MA27C0003X", "c@pr57.cn", "", "", "", "")));
                            assertEquals(200, pairProfA.deleteOutcome.status());
                            assertEquals(403, pairProfA.competingOutcome.status());
                            assertEquals(0, rt.support.uow.readOnly(tx -> tx.query(InvoiceProfile.class,
                                    new Repository.Query(buyerProfA.userId(), null, "ACTIVE", null, 50))).size());

                            var buyerProfB = rt.identity.register("pr57_prof_b_" + suffix, USER_PASS);
                            var pairProfB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyerProfB.token(), "invoice.profileSave",
                                            new InvoiceProfileSaveRequestDTO(null, "NORMAL", "ENTERPRISE",
                                                    "并发先建后删抬头B",
                                                    "91330100MA27D0004X", "d@pr57.cn", "", "", "", "")),
                                    () -> invokeRaw(rt, buyerProfB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));
                            assertEquals(200, pairProfB.competingOutcome.status());
                            assertEquals(200, pairProfB.deleteOutcome.status());
                            assertEquals(0, rt.support.uow.readOnly(tx -> tx.query(InvoiceProfile.class,
                                    new Repository.Query(buyerProfB.userId(), null, "ACTIVE", null, 50))).size(),
                                    "Newly saved InvoiceProfile must be soft-deleted when deleteAccount runs second");

                            // cart.change vs deleteAccount: BOTH orderings must leave 0 cart items!
                            var buyerCartA = rt.identity.register("pr57_cart_a_" + suffix, USER_PASS);
                            var pairCartA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyerCartA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, buyerCartA.token(), "cart.change",
                                            new CartChangeRequestDTO(offer.id(), 2, -1)));
                            assertEquals(200, pairCartA.deleteOutcome.status());
                            assertEquals(403, pairCartA.competingOutcome.status());
                            assertTrue(
                                    rt.support.uow.readOnly(tx -> tx.find(Cart.class, buyerCartA.userId())).isEmpty());

                            var buyerCartB = rt.identity.register("pr57_cart_b_" + suffix, USER_PASS);
                            var pairCartB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, buyerCartB.token(), "cart.change",
                                            new CartChangeRequestDTO(offer.id(), 2, -1)),
                                    () -> invokeRaw(rt, buyerCartB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));
                            assertEquals(200, pairCartB.competingOutcome.status());
                            assertEquals(200, pairCartB.deleteOutcome.status());
                            assertEquals(0, rt.support.uow.readOnly(
                                    tx -> tx.get(Cart.class, buyerCartB.userId())).items().size());

                            // buyer_address & buyer_favorite PII erasure on deleteAccount
                            var buyerPref = rt.identity.register("pr57_pref_" + suffix, USER_PASS);
                            invokeRaw(rt, buyerPref.token(), "buyer.addressSave",
                                    new BuyerAddressSaveRequestDTO(null, "注销测试收货人", "13800138999",
                                            "浙江省杭州市注销测试路1号", true));
                            invokeRaw(rt, buyerPref.token(), "buyer.favoriteToggle",
                                    new BuyerFavoriteToggleRequestDTO(offer.id()));
                            assertEquals(1, rt.support.buyerAddressStore().countByOwner(buyerPref.userId()));
                            assertEquals(1, rt.support.buyerFavoriteStore().countByOwner(buyerPref.userId()));
                            var delPref = invokeRaw(rt, buyerPref.token(), "identity.deleteAccount",
                                    new AccountDeleteRequestDTO("DELETE"));
                            assertEquals(200, delPref.status(), delPref.body());
                            assertEquals(0, rt.support.buyerAddressStore().countByOwner(buyerPref.userId()),
                                    "Deleted user must have 0 buyer_address rows");
                            assertEquals(0, rt.support.buyerFavoriteStore().countByOwner(buyerPref.userId()),
                                    "Deleted user must have 0 buyer_favorite rows");
                        }

                        // =========================================================================
                        // 4A & 4B. Barrier Test: deleteAccount vs merchant.apply & merchant.resubmit
                        // =========================================================================
                        {
                            var appUserA = rt.identity.register("pr57_mer_a_" + suffix, USER_PASS);
                            Evidence qualA = invokeAs(rt, appUserA.token(), "evidence.upload",
                                    new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"),
                                    Evidence.class);

                            var pairMerA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, appUserA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, appUserA.token(), "merchant.apply",
                                            new MerchantApplyRequestDTO("并发入驻商行A", qualA.id(),
                                                    Set.of("GENERAL"))));

                            assertEquals(200, pairMerA.deleteOutcome.status());
                            assertEquals(403, pairMerA.competingOutcome.status());
                            assertEquals("ACCOUNT_DISABLED", pairMerA.competingOutcome.code());
                            assertEquals(0, queryOwned(rt, Merchant.class, appUserA.userId()).size());

                            var appUserB = rt.identity.register("pr57_mer_b_" + suffix, USER_PASS);
                            Evidence qualB = invokeAs(rt, appUserB.token(), "evidence.upload",
                                    new EvidenceUploadRequestDTO("image/png", PNG_BASE64, "QUALIFICATION"),
                                    Evidence.class);

                            var pairMerB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, appUserB.token(), "merchant.apply",
                                            new MerchantApplyRequestDTO("并发入驻商行B", qualB.id(), Set.of("GENERAL"))),
                                    () -> invokeRaw(rt, appUserB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));

                            assertEquals(200, pairMerB.competingOutcome.status());
                            assertEquals(409, pairMerB.deleteOutcome.status());
                            assertEquals("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                                    pairMerB.deleteOutcome.code());
                            assertTrue(
                                    rt.support.uow.readOnly(tx -> tx.get(UserAccount.class, appUserB.userId()))
                                            .enabled());

                            // Also test merchant.resubmit on REJECTED merchant vs deleteAccount!
                            invokeOk(rt, reviewerAuth.token(), "merchant.review",
                                    new Commands.MerchantReview(
                                            queryOwned(rt, Merchant.class, appUserB.userId()).get(0).id(),
                                            false, "先驳回用于并发重提验证", ""));
                            String rejectedMerId = queryOwned(rt, Merchant.class, appUserB.userId()).get(0).id();
                            var pairResubB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, appUserB.token(), "merchant.resubmit",
                                            new MerchantResubmitRequestDTO(rejectedMerId, qualB.id(),
                                                    Set.of("GENERAL"))),
                                    () -> invokeRaw(rt, appUserB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));
                            assertEquals(200, pairResubB.competingOutcome.status());
                            assertEquals(409, pairResubB.deleteOutcome.status());
                            assertEquals("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
                                    pairResubB.deleteOutcome.code());
                        }

                        // =========================================================================
                        // 5A & 5B. Barrier Test: deleteAccount vs quotation.request & appointment.request
                        // =========================================================================
                        {
                            var qUserA = rt.identity.register("pr57_qt_a_" + suffix, USER_PASS);
                            var pairQtA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, qUserA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, qUserA.token(), "quotation.request",
                                            new QuoteRequestDTO(lot.id(), 1, "并发询价A")));
                            assertEquals(200, pairQtA.deleteOutcome.status());
                            assertEquals(403, pairQtA.competingOutcome.status());
                            assertEquals("ACCOUNT_DISABLED", pairQtA.competingOutcome.code());
                            assertEquals(0, queryOwned(rt, Quotation.class, qUserA.userId()).size());

                            var qUserB = rt.identity.register("pr57_qt_b_" + suffix, USER_PASS);
                            var pairQtB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, qUserB.token(), "quotation.request",
                                            new QuoteRequestDTO(lot.id(), 1, "并发询价B")),
                                    () -> invokeRaw(rt, qUserB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));
                            assertEquals(200, pairQtB.competingOutcome.status());
                            assertEquals(409, pairQtB.deleteOutcome.status());
                            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pairQtB.deleteOutcome.code());
                            assertTrue(rt.support.uow.readOnly(tx -> tx.get(UserAccount.class, qUserB.userId()))
                                    .enabled());

                            var aptUserA = rt.identity.register("pr57_apt_a_" + suffix, USER_PASS);
                            var pairAptA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, aptUserA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, aptUserA.token(), "appointment.request",
                                            new AppointmentCreateRequestDTO(lot.id(),
                                                    rt.support.now().plus(Duration.ofHours(6)), "并发预约A")));
                            assertEquals(200, pairAptA.deleteOutcome.status());
                            assertEquals(403, pairAptA.competingOutcome.status());
                            assertEquals("ACCOUNT_DISABLED", pairAptA.competingOutcome.code());
                            assertEquals(0, queryOwned(rt, Appointment.class, aptUserA.userId()).size());

                            var aptUserB = rt.identity.register("pr57_apt_b_" + suffix, USER_PASS);
                            var pairAptB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, aptUserB.token(), "appointment.request",
                                            new AppointmentCreateRequestDTO(lot.id(),
                                                    rt.support.now().plus(Duration.ofHours(6)), "并发预约B")),
                                    () -> invokeRaw(rt, aptUserB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));
                            assertEquals(200, pairAptB.competingOutcome.status());
                            assertEquals(409, pairAptB.deleteOutcome.status());
                            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pairAptB.deleteOutcome.code());
                            assertTrue(
                                    rt.support.uow.readOnly(tx -> tx.get(UserAccount.class, aptUserB.userId()))
                                            .enabled());

                            // 5C & 5D. Seller quotation.issue re-issuing an EXPIRED ISSUED quote vs buyer deleteAccount!
                            var qIssUserA = rt.identity.register("pr57_qiss_a_" + suffix, USER_PASS);
                            Quotation expQA = invokeAs(rt, qIssUserA.token(), "quotation.request",
                                    new QuoteRequestDTO(lot.id(), 1, "过期报价互斥A"), Quotation.class);
                            invokeOk(rt, sellerAuth.token(), "quotation.issue",
                                    new QuoteIssueRequestDTO(expQA.id(), 12000L,
                                            rt.support.now().plusMillis(800)));
                            Thread.sleep(900);
                            var pairQIssA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, qIssUserA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, sellerAuth.token(), "quotation.issue",
                                            new QuoteIssueRequestDTO(expQA.id(), 11800L,
                                                    rt.support.now().plus(Duration.ofHours(3)))));
                            assertEquals(200, pairQIssA.deleteOutcome.status(), pairQIssA.deleteOutcome.body());
                            assertEquals(422, pairQIssA.competingOutcome.status(), pairQIssA.competingOutcome.body());
                            assertEquals("BUYER_ACCOUNT_DISABLED", pairQIssA.competingOutcome.code());

                            var qIssUserB = rt.identity.register("pr57_qiss_b_" + suffix, USER_PASS);
                            Quotation expQB = invokeAs(rt, qIssUserB.token(), "quotation.request",
                                    new QuoteRequestDTO(lot.id(), 1, "过期报价互斥B"), Quotation.class);
                            invokeOk(rt, sellerAuth.token(), "quotation.issue",
                                    new QuoteIssueRequestDTO(expQB.id(), 12000L,
                                            rt.support.now().plusMillis(800)));
                            Thread.sleep(900);
                            var pairQIssB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, sellerAuth.token(), "quotation.issue",
                                            new QuoteIssueRequestDTO(expQB.id(), 11500L,
                                                    rt.support.now().plus(Duration.ofHours(3)))),
                                    () -> invokeRaw(rt, qIssUserB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));
                            assertEquals(200, pairQIssB.competingOutcome.status(), pairQIssB.competingOutcome.body());
                            assertEquals(409, pairQIssB.deleteOutcome.status(), pairQIssB.deleteOutcome.body());
                            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pairQIssB.deleteOutcome.code());
                            assertTrue(
                                    rt.support.uow.readOnly(tx -> tx.get(UserAccount.class, qIssUserB.userId()))
                                            .enabled());

                            // 5E & 5F. Late payment confirmation (payment.testConfirm on CANCELLED order) vs deleteAccount!
                            var lateBuyerB = rt.identity.register("pr57_late_b_" + suffix, USER_PASS);
                            PaymentOrder closedPayB = createCancelledOrderWithClosedTestPayment(
                                    rt, lateBuyerB.token(), financeAuth.token(), offer.id());
                            var pairLateB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, financeAuth.token(), "payment.testConfirm",
                                            new TestPaymentRequestDTO(closedPayB.id(), closedPayB.amountCents(),
                                                    closedPayB.payeeRef(), "LATE_TX_B_" + suffix)),
                                    () -> invokeRaw(rt, lateBuyerB.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));
                            assertEquals(200, pairLateB.competingOutcome.status(), pairLateB.competingOutcome.body());
                            assertEquals(409, pairLateB.deleteOutcome.status(), pairLateB.deleteOutcome.body());
                            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pairLateB.deleteOutcome.code());
                            assertEquals("PAYMENT_EXCEPTION",
                                    rt.support.uow.readOnly(tx -> tx.get(TradeOrder.class, closedPayB.orderId()))
                                            .state());
                            assertTrue(rt.support.uow
                                    .readOnly(tx -> tx.get(UserAccount.class, lateBuyerB.userId())).enabled());

                            var lateBuyerA = rt.identity.register("pr57_late_a_" + suffix, USER_PASS);
                            PaymentOrder closedPayA = createCancelledOrderWithClosedTestPayment(
                                    rt, lateBuyerA.token(), financeAuth.token(), offer.id());
                            var pairLateA = runDeleteFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, lateBuyerA.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")),
                                    () -> invokeRaw(rt, financeAuth.token(), "payment.testConfirm",
                                            new TestPaymentRequestDTO(closedPayA.id(), closedPayA.amountCents(),
                                                    closedPayA.payeeRef(), "LATE_TX_A_" + suffix)));
                            assertEquals(200, pairLateA.deleteOutcome.status(), pairLateA.deleteOutcome.body());
                            assertEquals(200, pairLateA.competingOutcome.status(), pairLateA.competingOutcome.body());
                            assertFalse(rt.support.uow
                                    .readOnly(tx -> tx.get(UserAccount.class, lateBuyerA.userId())).enabled());
                            assertEquals("PAYMENT_EXCEPTION",
                                    rt.support.uow.readOnly(tx -> tx.get(TradeOrder.class, closedPayA.orderId()))
                                            .state());

                            // 5G. Unvouchered bank arrival claim (payment.claimBank on CANCELLED order) vs deleteAccount!
                            var claimBuyer = rt.identity.register("pr57_claim_b_" + suffix, USER_PASS);
                            CheckoutQuote claimQuote = invokeAs(rt, claimBuyer.token(), "checkout.preview",
                                    new Commands.Preview(List.of(new Commands.Selection(offer.id(), 1, "")),
                                            shipDelivery()),
                                    CheckoutQuote.class);
                            TradeOrder claimOrder = invokeAs(rt, claimBuyer.token(), "order.place",
                                    Commands.PlaceOrder.fromQuote(claimQuote), TradeOrder.class);
                            invokeOk(rt, claimBuyer.token(), "order.cancel",
                                    new OrderIdRequestDTO(claimOrder.id()));
                            assertEquals("CANCELLED",
                                    rt.support.uow.readOnly(tx -> tx.get(TradeOrder.class, claimOrder.id())).state());

                            var pairClaimB = runCompetingFirstBarrier(executor, adminConn,
                                    () -> invokeRaw(rt, financeAuth.token(), "payment.claimBank",
                                            new BankClaimRequestDTO(claimOrder.id(), "LATE_BANK_CLAIM_" + suffix,
                                                    claimOrder.totalCents(), claimOrder.payeeRef(),
                                                    rt.support.now(), "并发对公补录测试")),
                                    () -> invokeRaw(rt, claimBuyer.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE")));
                            assertEquals(200, pairClaimB.competingOutcome.status(), pairClaimB.competingOutcome.body());
                            assertEquals(409, pairClaimB.deleteOutcome.status(), pairClaimB.deleteOutcome.body());
                            assertEquals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS", pairClaimB.deleteOutcome.code());
                            assertEquals("PAYMENT_EXCEPTION",
                                    rt.support.uow.readOnly(tx -> tx.get(TradeOrder.class, claimOrder.id())).state());
                            assertTrue(rt.support.uow
                                    .readOnly(tx -> tx.get(UserAccount.class, claimBuyer.userId())).enabled());
                        }

                        // =========================================================================
                        // 6. Multi-Buyer Concurrent order.place on Same SKU + Active Delete Hold
                        //    Proves zero cross-user row-lock contention and zero deadlocks!
                        // =========================================================================
                        {
                            WholesaleOffer hotOffer = invokeAs(rt, sellerAuth.token(), "wholesale.create",
                                    new Commands.WholesaleCreate(
                                            mer.id(), "spu-pr57-hot", "sku-pr57-hot", "爆款多买家抢购单品", "GENERAL", "件", 1, 1,
                                            List.of(new WholesaleOffer.Tier(1, 1500)), "", Set.of(DeliveryMethod.SHIP),
                                            0,
                                            "多买家并发验证", List.of(prodImg.id()), 5),
                                    WholesaleOffer.class);
                            invokeOk(rt, reviewerAuth.token(), "listing.review",
                                    new ListingReviewRequestDTO(hotOffer.id(), hotOffer.version(), true, "爆款上架"));

                            // Hold UserAccount FOR UPDATE on an unrelated deleting buyer during the entire multi-buyer burst
                            var deletingOther = rt.identity.register("pr57_unrelated_del_" + suffix, USER_PASS);
                            CountDownLatch delHoldingLock = new CountDownLatch(1);
                            CountDownLatch releaseDel = new CountDownLatch(1);
                            Future<HttpOutcome> delFuture = executor.submit(() -> {
                                TX_HOOK.set(new TxHook(() -> {
                                    delHoldingLock.countDown();
                                    awaitLatch(releaseDel, "releaseDel");
                                }, null, null));
                                try {
                                    return invokeRaw(rt, deletingOther.token(), "identity.deleteAccount",
                                            new AccountDeleteRequestDTO("DELETE"));
                                } finally {
                                    TX_HOOK.remove();
                                }
                            });
                            try {
                                assertTrue(delHoldingLock.await(10, TimeUnit.SECONDS));

                                int buyerCount = 8;
                                List<IdentityCasesLogin> buyers = new ArrayList<>();
                                List<CheckoutQuote> quotes = new ArrayList<>();
                                for (int i = 0; i < buyerCount; i++) {
                                    var b = rt.identity.register("pr57_mb_" + i + "_" + suffix, USER_PASS);
                                    buyers.add(new IdentityCasesLogin(b.userId(), b.token()));
                                    CheckoutQuote q = invokeAs(rt, b.token(), "checkout.preview",
                                            new Commands.Preview(List.of(new Commands.Selection(hotOffer.id(), 1, "")),
                                                    shipDelivery()),
                                            CheckoutQuote.class);
                                    quotes.add(q);
                                }

                                CountDownLatch startRace = new CountDownLatch(1);
                                AtomicInteger placedOk = new AtomicInteger();
                                AtomicInteger outOfStock = new AtomicInteger();
                                List<Throwable> unexpected = Collections.synchronizedList(new ArrayList<>());
                                List<Future<?>> futures = new ArrayList<>();

                                long burstStartNs = System.nanoTime();
                                for (int i = 0; i < buyerCount; i++) {
                                    final String tok = buyers.get(i).token();
                                    final CheckoutQuote q = quotes.get(i);
                                    futures.add(executor.submit(() -> {
                                        try {
                                            assertTrue(startRace.await(5, TimeUnit.SECONDS));
                                            HttpOutcome out = invokeRaw(rt, tok, "order.place",
                                                    Commands.PlaceOrder.fromQuote(q));
                                            if (out.status() == 200) {
                                                placedOk.incrementAndGet();
                                            } else if (out.status() == 409 && "OUT_OF_STOCK".equals(out.code())) {
                                                outOfStock.incrementAndGet();
                                            } else {
                                                unexpected.add(new AssertionError("Unexpected outcome: " + out));
                                            }
                                        } catch (Throwable t) {
                                            unexpected.add(t);
                                        }
                                    }));
                                }
                                startRace.countDown();
                                for (Future<?> f : futures) {
                                    f.get(15, TimeUnit.SECONDS);
                                }
                                long burstElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - burstStartNs);

                                // All 8 buyers completed BEFORE deletingOther even released its UserAccount lock!
                                assertTrue(unexpected.isEmpty(), () -> "Unexpected multi-buyer errors: " + unexpected);
                                assertEquals(5, placedOk.get());
                                assertEquals(3, outOfStock.get());
                                assertEquals(1L, releaseDel.getCount(), "releaseDel latch must still be held");
                                assertFalse(delFuture.isDone(),
                                        "Unrelated deleteAccount must still hold its UserAccount lock");
                                assertTrue(burstElapsedMs < 20_000,
                                        "Multi-buyer checkout should not contend: " + burstElapsedMs);

                                InventoryItem hotStock = rt.support.uow.readOnly(
                                        tx -> tx.get(InventoryItem.class, hotOffer.id()));
                                assertEquals(0, hotStock.available());
                                assertEquals(5, hotStock.reserved());
                            } finally {
                                releaseDel.countDown();
                            }
                            assertEquals(200, delFuture.get(10, TimeUnit.SECONDS).status());
                        }
                    } finally {
                        executor.shutdownNow();
                        executor.awaitTermination(5, TimeUnit.SECONDS);
                    }
                }
            } finally {
                activeTestSchema = null;
                executor.shutdownNow();
                executor.awaitTermination(5, TimeUnit.SECONDS);
                dropDatabaseQuietly(adminConn, testDb);
            }
        } finally {
            executor.shutdownNow();
            deleteDirQuietly(workDir);
        }
    }

    private record IdentityCasesLogin(String userId, String token) {}

    private record BarrierPair(HttpOutcome deleteOutcome, HttpOutcome competingOutcome) {}

    /**
     * Case A: Thread 1 (deleteAccount) acquires UserAccount FOR UPDATE and pauses right after
     * hasActiveBuyerObligations returns false; Thread 2 starts competing command and genuinely blocks
     * in MySQL 8 InnoDB on UserAccount FOR UPDATE until Thread 1 commits.
     */
    private static BarrierPair runDeleteFirstBarrier(
            ExecutorService executor,
            Connection adminConn,
            Callable<HttpOutcome> deleteCall,
            Callable<HttpOutcome> competingCall) throws Exception {
        CountDownLatch t1HoldingUserLock = new CountDownLatch(1);
        CountDownLatch allowT1Commit = new CountDownLatch(1);
        CountDownLatch t2EnteringForUpdate = new CountDownLatch(1);

        Future<HttpOutcome> f1 = executor.submit(() -> {
            TX_HOOK.set(new TxHook(() -> {
                t1HoldingUserLock.countDown();
                awaitLatch(allowT1Commit, "allowT1Commit");
            }, null, null));
            try {
                return deleteCall.call();
            } finally {
                TX_HOOK.remove();
            }
        });

        try {
            assertTrue(t1HoldingUserLock.await(10, TimeUnit.SECONDS), "T1 did not reach obligation-checked barrier");

            Future<HttpOutcome> f2 = executor.submit(() -> {
                TX_HOOK.set(new TxHook(null, t2EnteringForUpdate::countDown, null));
                try {
                    return competingCall.call();
                } finally {
                    TX_HOOK.remove();
                }
            });

            assertTrue(t2EnteringForUpdate.await(10, TimeUnit.SECONDS), "T2 did not reach UserAccount FOR UPDATE");
            awaitInnoDbRowLockWait(adminConn, activeTestSchema);
            assertFalse(f2.isDone(), "T2 must be blocked on UserAccount FOR UPDATE while T1 holds lock");

            allowT1Commit.countDown();
            HttpOutcome dOut = f1.get(15, TimeUnit.SECONDS);
            HttpOutcome cOut = f2.get(15, TimeUnit.SECONDS);
            return new BarrierPair(dOut, cOut);
        } finally {
            allowT1Commit.countDown();
        }
    }

    /**
     * Case B: Thread 2 (competing obligation command) acquires UserAccount FOR UPDATE, completes writes,
     * and pauses right before Connection.commit(); Thread 1 (deleteAccount) starts and genuinely blocks
     * in MySQL 8 InnoDB on UserAccount FOR UPDATE until Thread 2 commits.
     */
    private static BarrierPair runCompetingFirstBarrier(
            ExecutorService executor,
            Connection adminConn,
            Callable<HttpOutcome> competingCall,
            Callable<HttpOutcome> deleteCall) throws Exception {
        CountDownLatch t2ReadyToCommit = new CountDownLatch(1);
        CountDownLatch allowT2Commit = new CountDownLatch(1);
        CountDownLatch t1EnteringForUpdate = new CountDownLatch(1);

        Future<HttpOutcome> f2 = executor.submit(() -> {
            TX_HOOK.set(new TxHook(null, null, () -> {
                t2ReadyToCommit.countDown();
                awaitLatch(allowT2Commit, "allowT2Commit");
            }));
            try {
                return competingCall.call();
            } finally {
                TX_HOOK.remove();
            }
        });

        try {
            assertTrue(t2ReadyToCommit.await(10, TimeUnit.SECONDS), "T2 did not reach pre-commit barrier");

            Future<HttpOutcome> f1 = executor.submit(() -> {
                TX_HOOK.set(new TxHook(null, t1EnteringForUpdate::countDown, null));
                try {
                    return deleteCall.call();
                } finally {
                    TX_HOOK.remove();
                }
            });

            assertTrue(t1EnteringForUpdate.await(10, TimeUnit.SECONDS), "T1 did not reach UserAccount FOR UPDATE");
            awaitInnoDbRowLockWait(adminConn, activeTestSchema);
            assertFalse(f1.isDone(), "T1 must be blocked on UserAccount FOR UPDATE while T2 holds lock");

            allowT2Commit.countDown();
            HttpOutcome cOut = f2.get(15, TimeUnit.SECONDS);
            HttpOutcome dOut = f1.get(15, TimeUnit.SECONDS);
            return new BarrierPair(dOut, cOut);
        } finally {
            allowT2Commit.countDown();
        }
    }

    private static void awaitInnoDbRowLockWait(Connection adminConn, String schemaName) throws Exception {
        boolean perfSchemaOn = false;
        try (Statement st = adminConn.createStatement();
                ResultSet rs = st.executeQuery("SELECT @@performance_schema")) {
            if (rs.next()) {
                perfSchemaOn = rs.getInt(1) == 1;
            }
        }
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            if (perfSchemaOn && schemaName != null) {
                try (PreparedStatement ps = adminConn.prepareStatement(
                        "SELECT COUNT(*) FROM performance_schema.data_lock_waits w "
                                + "JOIN performance_schema.data_locks d "
                                + "ON d.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID "
                                + "WHERE d.OBJECT_SCHEMA = ? AND d.OBJECT_NAME = 'user_account'")) {
                    ps.setString(1, schemaName);
                    try (ResultSet rs = ps.executeQuery()) {
                        if (rs.next() && rs.getInt(1) >= 1) {
                            return;
                        }
                    }
                }
            } else {
                try (Statement st = adminConn.createStatement();
                        ResultSet rs = st.executeQuery(
                                "SELECT COUNT(*) FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT'")) {
                    if (rs.next() && rs.getInt(1) >= 1) {
                        return;
                    }
                }
            }
            Thread.sleep(15);
        }
        throw new AssertionError("Expected active InnoDB row lock wait on " + schemaName + ".user_account");
    }

    private static DataSource wrapDataSource(DataSource delegate) {
        return (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    try {
                        Object out = method.invoke(delegate, args);
                        if ("getConnection".equals(method.getName()) && out instanceof Connection conn) {
                            return wrapConnection(conn);
                        }
                        return out;
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
    }

    private static Connection wrapConnection(Connection delegate) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    try {
                        if ("commit".equals(method.getName())) {
                            TxHook hook = TX_HOOK.get();
                            if (hook != null && hook.beforeCommit != null
                                    && hook.commitFired.compareAndSet(false, true)) {
                                hook.beforeCommit.run();
                            }
                        }
                        Object out = method.invoke(delegate, args);
                        if ("prepareStatement".equals(method.getName())
                                && args != null && args.length >= 1 && args[0] instanceof String sql
                                && out instanceof PreparedStatement ps) {
                            return wrapPreparedStatement(ps, sql);
                        }
                        return out;
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
    }

    private static PreparedStatement wrapPreparedStatement(PreparedStatement delegate, String sql) {
        final String[] param1 = {null};
        return (PreparedStatement) Proxy.newProxyInstance(
                PreparedStatement.class.getClassLoader(),
                new Class<?>[]{PreparedStatement.class},
                (proxy, method, args) -> {
                    try {
                        String mName = method.getName();
                        if ("setString".equals(mName) && args != null && args.length == 2
                                && Integer.valueOf(1).equals(args[0]) && args[1] instanceof String s) {
                            param1[0] = s;
                        }
                        if (("execute".equals(mName) || "executeQuery".equals(mName))
                                && sql.contains("FROM user_account")
                                && sql.trim().endsWith("FOR UPDATE")) {
                            TxHook hook = TX_HOOK.get();
                            if (hook != null && hook.beforeUserForUpdate != null
                                    && hook.lockFired.compareAndSet(false, true)) {
                                hook.beforeUserForUpdate.run();
                            }
                        }
                        Object out = method.invoke(delegate, args);
                        if ("close".equals(mName)
                                && sql.contains("FROM appointment")) {
                            TxHook hook = TX_HOOK.get();
                            if (hook != null && hook.afterDeleteObligationScan != null
                                    && hook.scanFired.compareAndSet(false, true)) {
                                hook.afterDeleteObligationScan.run();
                            }
                        }
                        return out;
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
    }

    private static TradeOrder createCompletedOrder(
            RuntimeWiring rt,
            String buyerToken,
            String sellerToken,
            String financeToken,
            String offerId,
            int qty) {
        CheckoutQuote quote = invokeAs(rt, buyerToken, "checkout.preview",
                new Commands.Preview(List.of(new Commands.Selection(offerId, qty, "")), shipDelivery()),
                CheckoutQuote.class);
        TradeOrder order = invokeAs(rt, buyerToken, "order.place",
                Commands.PlaceOrder.fromQuote(quote), TradeOrder.class);
        PaymentOrder pay = invokeAs(rt, buyerToken, "payment.create",
                new PaymentCreateRequestDTO(order.id(), "TEST"), PaymentOrder.class);
        invokeOk(rt, financeToken, "payment.testConfirm",
                new TestPaymentRequestDTO(pay.id(), pay.amountCents(), pay.payeeRef(), "TX_" + UUID.randomUUID()));
        String lineId = order.lines().get(0).lineId();
        Shipment shp = invokeAs(rt, sellerToken, "shipment.create",
                new ShipRequestDTO(order.id(), Map.of(lineId, qty), "顺丰", "SF_" + UUID.randomUUID(), null, null),
                Shipment.class);
        invokeOk(rt, buyerToken, "shipment.receive", new ReceiveRequestDTO(shp.id(), Map.of(lineId, qty)));
        TradeOrder reloaded = rt.support.uow.readOnly(tx -> tx.get(TradeOrder.class, order.id()));
        assertEquals("COMPLETED", reloaded.state());
        return reloaded;
    }

    private static PaymentOrder createCancelledOrderWithClosedTestPayment(
            RuntimeWiring rt,
            String buyerToken,
            String financeToken,
            String offerId) {
        CheckoutQuote quote = invokeAs(rt, buyerToken, "checkout.preview",
                new Commands.Preview(List.of(new Commands.Selection(offerId, 1, "")), shipDelivery()),
                CheckoutQuote.class);
        TradeOrder order = invokeAs(rt, buyerToken, "order.place",
                Commands.PlaceOrder.fromQuote(quote), TradeOrder.class);
        PaymentOrder pay = invokeAs(rt, buyerToken, "payment.create",
                new PaymentCreateRequestDTO(order.id(), "TEST"), PaymentOrder.class);
        invokeOk(rt, buyerToken, "order.cancel", new OrderIdRequestDTO(order.id()));
        invokeOk(rt, financeToken, "payment.closeUnpaid",
                new CloseUnpaidRequestDTO(order.id(), pay.id(), "CLOSE-REF-" + UUID.randomUUID()));
        assertEquals("CANCELLED", rt.support.uow.readOnly(tx -> tx.get(TradeOrder.class, order.id())).state());
        return pay;
    }

    private static <T extends com.yifulu.market.domain.shared.Aggregate> List<T> queryOwned(
            RuntimeWiring rt, Class<T> type, String ownerId) {
        return rt.support.uow.readOnly(tx -> tx.query(type, new Repository.Query(ownerId, null, null, null, 100)));
    }

    private static Delivery shipDelivery() {
        return new Delivery("SHIP", "PR57收货人", "13800138057", "杭州市滨江区网商路57号");
    }

    @SuppressWarnings("unchecked")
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
        env.put("PICKUP_SECRET", "pr57-it-pickup-secret-not-for-prod-0123456789abcdef");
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

    private static void awaitLatch(CountDownLatch latch, String name) {
        try {
            if (!latch.await(15, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Timed out waiting for latch: " + name);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted waiting for latch: " + name, e);
        }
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
