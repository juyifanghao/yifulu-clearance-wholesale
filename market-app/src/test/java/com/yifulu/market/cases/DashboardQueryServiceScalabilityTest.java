package com.yifulu.market.cases;

import com.yifulu.market.cases.identity.AccessPolicy;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.operations.DashboardQueryService;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Appointment;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.types.Codec;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 验证经营看板全链路纯 CQRS 投影与状态类指标下推 countByState（零大对象快照扫描，缺失投影立即 fail-fast）。 */
class DashboardQueryServiceScalabilityTest {
    private static final Instant FIXED_NOW = Instant.parse("2026-06-15T10:00:00Z");

    @Test
    void platformVerifierAndReviewerAvoidFullPayloadScansForStateOnlyAggregates() throws Exception {
        try (var uow = new MemoryUnitOfWork()) {
            seedDashboardFixtures(uow);
            var queryLog = new ArrayList<String>();
            var countLog = new ArrayList<String>();
            var projectionLog = new ArrayList<String>();
            var auth = new StubAuth(
                    Set.of("platform.payment.verify", "platform.merchant.review", "platform.aftersales.decide"),
                    Set.of());
            var service = new DashboardQueryService(
                    auth, recordingReadOnlyRuntime(uow, queryLog, countLog, projectionLog));

            Map<String, Object> result = service.dashboard(new Actor("verifier-1"), "platform", null, "7d");

            assertEquals(1L, result.get("closingOrders"));
            assertEquals(1L, result.get("paymentExceptions"));
            assertEquals(2L, result.get("pendingPayments"));
            assertEquals(1L, result.get("pendingBankVouchers"));
            assertEquals(2L, result.get("pendingRefunds"));
            assertEquals(4L, result.get("pendingInvoices"));
            assertEquals(2L, result.get("pendingRedFlushVerifications"));
            assertEquals(1L, result.get("pendingMerchantReviews"));
            assertEquals(1L, result.get("activeMerchants"));
            assertEquals(1L, result.get("suspendedMerchants"));
            assertEquals(1L, result.get("disputedAfterSales"));

            // 交易看板统一走 summarizeTradeDashboard 投影，发票/对账走 SQL 聚合投影，纯状态计数聚合走 countByStates/countByState，零全量快照扫描
            assertFalse(queryLog.contains("TradeOrder:null"), "Verifier-only role should not scan TradeOrder payloads");
            assertFalse(queryLog.contains("RefundOrder:null"),
                    "Verifier-only role should not scan RefundOrder payloads");
            assertFalse(queryLog.contains("PaymentOrder:PENDING"), "Pending payment count should use countByStates");
            assertFalse(queryLog.contains("PaymentVoucher:SUBMITTED"), "Bank voucher count should use countByStates");
            assertFalse(queryLog.contains("Merchant:null"), "Merchant state counts should use countByState");
            assertFalse(queryLog.contains("AfterSalesCase:DISPUTED"), "AfterSales count should use countByStates");
            assertFalse(queryLog.contains("InvoiceRequest:null"),
                    "Invoice queues must use summarizePlatformInvoiceQueues projection without scanAll");
            assertFalse(queryLog.contains("InvoiceRequest:RED_FLUSHED"),
                    "RED_FLUSHED invoice verification count must be pushed down via summarizePlatformInvoiceQueues");
            assertTrue(projectionLog.contains("summarizeTradeDashboard:null"));
            assertTrue(projectionLog.contains("summarizePlatformInvoiceQueues"));
            assertTrue(countLog.contains("Merchant:null"));
            assertTrue(countLog.contains("PaymentOrder:null"));
            assertTrue(countLog.contains("PaymentVoucher:null"));
            assertTrue(countLog.contains("RefundOrder:null"));
            assertTrue(countLog.contains("AfterSalesCase:null"));
        }
    }

    @Test
    void merchantShipperAndAfterSalesRolesAvoidFullOrderAndAfterSalesScans() throws Exception {
        try (var uow = new MemoryUnitOfWork()) {
            seedDashboardFixtures(uow);
            var queryLog = new ArrayList<String>();
            var countLog = new ArrayList<String>();
            var projectionLog = new ArrayList<String>();
            var auth = new StubAuth(
                    Set.of(),
                    Set.of("merchant.order.ship", "merchant.aftersales.read", "merchant.quote.read"));
            var service = new DashboardQueryService(
                    auth, recordingReadOnlyRuntime(uow, queryLog, countLog, projectionLog));

            Map<String, Object> result = service.dashboard(new Actor("shipper-1"), "merchant", "m-1", "7d");

            assertEquals(1L, result.get("pendingShipments"));
            assertEquals(2L, result.get("pendingAfterSales"));
            assertEquals(1L, result.get("pendingAppointments"));
            assertEquals(0L, result.get("pendingQuotes"));

            assertFalse(queryLog.contains("TradeOrder:ACTIVE"),
                    "Shipper-only merchant dashboard must use summarizeTradeDashboard projection instead of scanning ACTIVE TradeOrder payloads");
            assertFalse(queryLog.contains("TradeOrder:null"),
                    "Shipper-only merchant dashboard must not scan closed/cancelled TradeOrder history");
            assertFalse(queryLog.contains("Quotation:REQUESTED"),
                    "Merchant pendingQuotes must use countActionablePendingQuotes projection");
            assertFalse(queryLog.contains("AfterSalesCase:null"),
                    "Merchant pendingAfterSales must use countByState without payload scan");
            assertFalse(queryLog.contains("Appointment:REQUESTED"),
                    "Merchant pendingAppointments must use countActionablePendingAppointments projection");
            assertTrue(projectionLog.contains("summarizeTradeDashboard:m-1"));
            assertTrue(projectionLog.contains("countActionablePendingQuotes:m-1"));
            assertTrue(projectionLog.contains("countActionablePendingAppointments:m-1"));
            assertTrue(countLog.contains("AfterSalesCase:m-1"));
        }
    }

    @Test
    void dashboardFailsFastWhenReadRepositoryOmitsRequiredProjections() throws Exception {
        try (var uow = new MemoryUnitOfWork()) {
            seedDashboardFixtures(uow);
            ReadOnlyCaseRuntime emptyProjectionRuntime = emptyProjectionRuntime(uow);

            var tradeAuth = new StubAuth(Set.of("platform.order.read"), Set.of());
            assertThrows(
                    IllegalStateException.class,
                    () -> new DashboardQueryService(tradeAuth, emptyProjectionRuntime)
                            .dashboard(new Actor("ops-1"), "platform", null, "7d"));

            var platformCatalogAuth = new StubAuth(Set.of("platform.catalog.manage"), Set.of());
            assertThrows(
                    IllegalStateException.class,
                    () -> new DashboardQueryService(platformCatalogAuth, emptyProjectionRuntime)
                            .dashboard(new Actor("ops-2"), "platform", null, "7d"));

            var merchantCatalogAuth = new StubAuth(Set.of(), Set.of("merchant.inventory.read"));
            assertThrows(
                    IllegalStateException.class,
                    () -> new DashboardQueryService(merchantCatalogAuth, emptyProjectionRuntime)
                            .dashboard(new Actor("mer-1"), "merchant", "m-1", "7d"));

            var merchantQuoteAuth = new StubAuth(Set.of(), Set.of("merchant.quote.read"));
            assertThrows(
                    IllegalStateException.class,
                    () -> new DashboardQueryService(merchantQuoteAuth, emptyProjectionRuntime)
                            .dashboard(new Actor("mer-2"), "merchant", "m-1", "7d"));

            var plainBuyerAuth = new StubAuth(Set.of(), Set.of());
            assertThrows(
                    IllegalStateException.class,
                    () -> new DashboardQueryService(plainBuyerAuth, emptyProjectionRuntime)
                            .dashboard(new Actor("buyer-1"), "buyer", null, "all"));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void buyerScopeAggregatesThousandOrdersIsolatesBuyersAndExcludesExpiredQuotesViaCqrsProjection() throws Exception {
        try (var uow = new MemoryUnitOfWork()) {
            seedBuyerIsolationAndThousandOrdersFixtures(uow);
            var queryLog = new ArrayList<String>();
            var countLog = new ArrayList<String>();
            var projectionLog = new ArrayList<String>();
            var zeroRoleBuyerAuth = new StubAuth(Set.of(), Set.of());
            var service = new DashboardQueryService(
                    zeroRoleBuyerAuth, recordingReadOnlyRuntime(uow, queryLog, countLog, projectionLog));

            Map<String, Object> buyerAll = service.dashboard(
                    new Actor("buyer-scale-a"), "buyer", "spoofed-merchant-id", "all");

            assertEquals(
                    Set.of(
                            "scope",
                            "merchantId",
                            "window",
                            "windowStart",
                            "generatedAt",
                            "metricDefinitions",
                            "ordersCreated",
                            "ordersByState",
                            "pendingQuotes",
                            "pendingAppointments",
                            "pendingAfterSales",
                            "pendingPay",
                            "pendingReceive",
                            "pendingPickup",
                            "invoiceCount"),
                    buyerAll.keySet(),
                    "Buyer dashboard must expose only buyer summary keys and omit all platform/merchant financial keys");
            assertEquals("buyer", buyerAll.get("scope"));
            assertEquals("", buyerAll.get("merchantId"));
            assertEquals("all", buyerAll.get("window"));
            assertEquals(800L, buyerAll.get("ordersCreated"));
            assertEquals(
                    Map.of(
                            "ACTIVE", 190L,
                            "CANCELLED", 120L,
                            "COMPLETED", 280L,
                            "PENDING_PAYMENT", 210L),
                    (Map<String, Long>) buyerAll.get("ordersByState"));
            // 3 valid quotes (REQUESTED + unexpired ISSUED + unexpired ACCEPTED); excludes expired, consumed, withdrawn, revised lot & buyer-b
            assertEquals(3L, buyerAll.get("pendingQuotes"));
            // 2 active appointments (REQUESTED + ACCEPTED); excludes DECLINED, CANCELLED & buyer-b
            assertEquals(2L, buyerAll.get("pendingAppointments"));
            // 5 active aftersales (APPLIED + DISPUTED + RETURN_IN_TRANSIT + REFUNDING + REJECTED); excludes REFUNDED, CLOSED & buyer-b
            assertEquals(5L, buyerAll.get("pendingAfterSales"));
            assertTrue(queryLog.isEmpty(), "Buyer dashboard must not scan aggregate payloads in DashboardQueryService");
            assertTrue(countLog.isEmpty(), "Buyer dashboard must use single summarizeBuyerDashboard projection");
            assertEquals(List.of("summarizeBuyerDashboard:buyer-scale-a"), projectionLog);

            // Window filtering: 280 COMPLETED orders were created 45 days ago, remaining 520 within 7d
            Map<String, Object> buyer7d = service.dashboard(new Actor("buyer-scale-a"), "buyer", null, "7d");
            assertEquals(520L, buyer7d.get("ordersCreated"));
            assertEquals(
                    Map.of(
                            "ACTIVE", 190L,
                            "CANCELLED", 120L,
                            "PENDING_PAYMENT", 210L),
                    (Map<String, Long>) buyer7d.get("ordersByState"));

            // Strict isolation: Buyer B only sees Buyer B's 250 orders and pending items
            Map<String, Object> buyerB = service.dashboard(new Actor("buyer-scale-b"), "buyer", null, "all");
            assertEquals(250L, buyerB.get("ordersCreated"));
            assertEquals(
                    Map.of(
                            "ACTIVE", 151L,
                            "PENDING_PAYMENT", 99L),
                    (Map<String, Long>) buyerB.get("ordersByState"));
            assertEquals(1L, buyerB.get("pendingQuotes"));
            assertEquals(1L, buyerB.get("pendingAppointments"));
            assertEquals(1L, buyerB.get("pendingAfterSales"));

            // Fresh Buyer C sees clean zeros
            Map<String, Object> buyerC = service.dashboard(new Actor("buyer-scale-c"), "buyer", null, "all");
            assertEquals(0L, buyerC.get("ordersCreated"));
            assertEquals(Map.of(), buyerC.get("ordersByState"));
            assertEquals(0L, buyerC.get("pendingQuotes"));
            assertEquals(0L, buyerC.get("pendingAppointments"));
            assertEquals(0L, buyerC.get("pendingAfterSales"));
        }
    }

    @Test
    void platformReconciliationReaderSkipsSnapshotScansWhenAllMatchedOrOutOfWindow() throws Exception {
        try (var uow = new MemoryUnitOfWork()) {
            seedDashboardFixtures(uow);
            uow.transact(tx -> {
                for (int i = 0; i < 25; i++) {
                    Instant pEnd = FIXED_NOW.minusSeconds((long) i * 3600L);
                    tx.save(new Reconciliation("rec-ok-" + i, 0, "fin-1", "m-1", pEnd,
                            "stmt-" + i, List.of(), 4, pEnd.minusSeconds(3600L), pEnd,
                            "BANK", "payee-1", 4, 0, "MATCHED"), -1);
                }
                return null;
            });
            var queryLog = new ArrayList<String>();
            var countLog = new ArrayList<String>();
            var projectionLog = new ArrayList<String>();
            var auth = new StubAuth(Set.of("platform.reconciliation.read"), Set.of());
            var service = new DashboardQueryService(
                    auth, recordingReadOnlyRuntime(uow, queryLog, countLog, projectionLog));

            Map<String, Object> matchedOnly = service.dashboard(new Actor("recon-1"), "platform", null, "7d");
            assertEquals(0L, matchedOnly.get("reconciliationMismatches"));
            assertTrue(projectionLog.contains("countUnresolvedReconciliationMismatches"));
            assertFalse(queryLog.contains("Reconciliation:null"),
                    "All-matched reconciliation history must not scan Reconciliation payloads");
            assertFalse(queryLog.contains("Reconciliation:MISMATCH_DETECTED"),
                    "Reconciliation mismatch count must be pushed down without scanning payloads");

            // Add an older unresolved MISMATCH_DETECTED (20d ago): 7d trend window must still surface it
            // as an open reconciliation exception, and only drop it once a later MATCHED resolves that scope.
            uow.transact(tx -> {
                Instant oldEnd = FIXED_NOW.minusSeconds(20L * 86400L);
                tx.save(new Reconciliation("rec-old-mis", 0, "fin-1", "m-1", oldEnd,
                        "stmt-old-mis", List.of("DIFF:1"), 4, oldEnd.minusSeconds(3600L), oldEnd,
                        "BANK", "payee-1", 4, 0, "MISMATCH_DETECTED"), -1);
                return null;
            });
            queryLog.clear();
            countLog.clear();
            projectionLog.clear();
            Map<String, Object> oldMismatch = service.dashboard(new Actor("recon-1"), "platform", null, "7d");
            assertEquals(1L, oldMismatch.get("reconciliationMismatches"));
            assertTrue(projectionLog.contains("countUnresolvedReconciliationMismatches"));
            assertTrue(queryLog.isEmpty(), "SQL pushdown must eliminate JVM Reconciliation scanAll");
        }
    }

    @Test
    void platformCatalogMetricsRespectEnabledScenesAndAggregatePublishedByCategory() throws Exception {
        try (var uow = new MemoryUnitOfWork()) {
            uow.transact(tx -> {
                var disc = new Disclosure("USED_EQUIPMENT", "无明显瑕疵", 2024, "杭州", List.of("ev-lot-1"),
                        "现场点交", "现状交接", "v1");
                // 2 active pending clearance lots + 1 published active + 1 published expired + 1 suspended
                tx.save(new ClearanceLot("lot-p1", 0L, "m-1", "待审清仓1", "EQUIPMENT", "PIECE",
                        List.of(new ClearanceLot.AssetLine("AST-P1", "设备1", 5, "台")), 10000L, true,
                        disc, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400),
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "PENDING_REVIEW", "", null, "lot-p1"), -1);
                tx.save(new ClearanceLot("lot-p2", 0L, "m-1", "待审清仓2", "EQUIPMENT", "PIECE",
                        List.of(new ClearanceLot.AssetLine("AST-P2", "设备2", 5, "台")), 10000L, true,
                        disc, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400),
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "PENDING_REVIEW", "", null, "lot-p2"), -1);
                tx.save(new ClearanceLot("lot-pub-active", 0L, "m-1", "在售清仓", "COLD_CHAIN", "PIECE",
                        List.of(new ClearanceLot.AssetLine("AST-A1", "冰柜", 3, "台")), 20000L, true,
                        disc, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400),
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "PUBLISHED", "ok", FIXED_NOW,
                        "lot-pub-active"),
                        -1);
                tx.save(new ClearanceLot("lot-pub-expired", 0L, "m-1", "过期清仓", "COLD_CHAIN", "PIECE",
                        List.of(new ClearanceLot.AssetLine("AST-E1", "过期冰柜", 3, "台")), 20000L, true,
                        disc, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.minusSeconds(60),
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "PUBLISHED", "ok", FIXED_NOW,
                        "lot-pub-expired"),
                        -1);
                tx.save(new ClearanceLot("lot-susp", 0L, "m-1", "下架清仓", "EQUIPMENT", "PIECE",
                        List.of(new ClearanceLot.AssetLine("AST-S1", "下架设备", 2, "台")), 10000L, true,
                        disc, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400),
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "SUSPENDED", "off", null, "lot-susp"), -1);

                // 3 pending wholesale offers + 2 published wholesale offers (OFFICE & COLD_CHAIN) + 1 suspended
                var tiers = List.of(new WholesaleOffer.Tier(1, 5000L));
                for (int i = 1; i <= 3; i++) {
                    tx.save(new WholesaleOffer("off-p-" + i, 0, "m-1", "spu-p-" + i, "SKU-P-" + i,
                            "待审批发" + i, "OFFICE", "件", 1, 1, tiers, null, Set.of(DeliveryMethod.SHIP), 0L,
                            "desc", List.of("ev-o"), Map.of(), FulfillmentMode.COMPANY_WAREHOUSE, null, "", null,
                            ListingState.PENDING_REVIEW.name(), "", null, "off-p-" + i), -1);
                }
                tx.save(new WholesaleOffer("off-pub-1", 0, "m-1", "spu-pub-1", "SKU-PUB-1",
                        "在售办公1", "OFFICE", "箱", 1, 1, tiers, null, Set.of(DeliveryMethod.SHIP), 0L,
                        "desc", List.of("ev-o"), Map.of(), FulfillmentMode.COMPANY_WAREHOUSE, null, "", null,
                        ListingState.PUBLISHED.name(), "ok", FIXED_NOW, "off-pub-1"), -1);
                tx.save(new WholesaleOffer("off-pub-2", 0, "m-1", "spu-pub-2", "SKU-PUB-2",
                        "在售冷链1", "COLD_CHAIN", "台", 1, 1, tiers, null, Set.of(DeliveryMethod.SHIP), 0L,
                        "desc", List.of("ev-o"), Map.of(), FulfillmentMode.COMPANY_WAREHOUSE, null, "", null,
                        ListingState.PUBLISHED.name(), "ok", FIXED_NOW, "off-pub-2"), -1);
                tx.save(new WholesaleOffer("off-susp", 0, "m-1", "spu-susp", "SKU-SUSP",
                        "下架批发", "OFFICE", "件", 1, 1, tiers, null, Set.of(DeliveryMethod.SHIP), 0L,
                        "desc", List.of("ev-o"), Map.of(), FulfillmentMode.COMPANY_WAREHOUSE, null, "", null,
                        ListingState.SUSPENDED.name(), "off", null, "off-susp"), -1);
                return null;
            });

            var auth = new StubAuth(
                    Set.of("platform.clearance.review", "platform.wholesale.review", "platform.catalog.manage"),
                    Set.of());

            // 1. Single-scene deployment (ENABLED_SCENES=WHOLESALE) must exclude historical clearance items (#783)
            Settings wholesaleOnly = new Settings(
                    false, Set.of("OFFICE", "EQUIPMENT", "COLD_CHAIN"), true, true,
                    "LOCAL_TEST_ONLY", "LOCAL_TEST_ONLY",
                    Duration.ofMinutes(30), Duration.ofHours(24), Duration.ofHours(48), Duration.ofHours(72),
                    Set.of(MarketScene.WHOLESALE), EnumSet.allOf(SellerType.class), true);
            var singleSceneService = new DashboardQueryService(
                    auth, recordingReadOnlyRuntime(uow, new ArrayList<>(), new ArrayList<>(), new ArrayList<>(),
                            wholesaleOnly));

            Map<String, Object> singleResult = singleSceneService.dashboard(
                    new Actor("admin-1"), "platform", null, "7d");
            assertEquals(3L, singleResult.get("pendingListingReviews"));
            assertEquals(3L, singleResult.get("pendingWholesaleReviews"));
            assertEquals(2L, singleResult.get("publishedWholesaleListings"));
            assertEquals(1L, singleResult.get("suspendedListings"));
            assertNull(singleResult.get("pendingClearanceReviews"));
            assertNull(singleResult.get("publishedClearanceListings"));
            assertEquals(Map.of("COLD_CHAIN", 1L, "OFFICE", 1L), singleResult.get("publishedByCategory"));

            // 2. Dual-scene deployment aggregates active published counts across both scenes & excludes expired (#784)
            var dualSceneService = new DashboardQueryService(
                    auth, recordingReadOnlyRuntime(uow, new ArrayList<>(), new ArrayList<>(), new ArrayList<>()));
            Map<String, Object> dualResult = dualSceneService.dashboard(
                    new Actor("admin-1"), "platform", null, "7d");
            assertEquals(5L, dualResult.get("pendingListingReviews"));
            assertEquals(2L, dualResult.get("pendingClearanceReviews"));
            assertEquals(3L, dualResult.get("pendingWholesaleReviews"));
            assertEquals(1L, dualResult.get("publishedClearanceListings"));
            assertEquals(2L, dualResult.get("publishedWholesaleListings"));
            assertEquals(2L, dualResult.get("suspendedListings"));
            assertEquals(Map.of("COLD_CHAIN", 2L, "OFFICE", 1L), dualResult.get("publishedByCategory"));
        }
    }

    private static void seedDashboardFixtures(MemoryUnitOfWork uow) {
        uow.transact(tx -> {
            var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 2, 10000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var delivery = new Delivery(DeliveryMethod.SHIP, "张三", "13800000000", "杭州市余杭区", "");
            tx.save(new TradeOrder("ord-active", 0, "buyer-1", "m-1", "WHOLESALE", List.of(line), 10000L, 0L, 10000L,
                    delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(), RefundBudget.empty(),
                    FIXED_NOW.minusSeconds(3600), FIXED_NOW.plusSeconds(3600), SellerType.MERCHANT.name()), -1);
            tx.save(new TradeOrder("ord-closing", 0, "buyer-1", "m-1", "WHOLESALE", List.of(line), 10000L, 0L, 10000L,
                    delivery, "payee-1", "CLOSING", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                    FIXED_NOW.minusSeconds(7200), FIXED_NOW.plusSeconds(3600), SellerType.MERCHANT.name()), -1);
            tx.save(new TradeOrder("ord-exc", 0, "buyer-1", "m-1", "WHOLESALE", List.of(line), 10000L, 0L, 10000L,
                    delivery, "payee-1", "PAYMENT_EXCEPTION", "PAID", Map.of(), Map.of(), RefundBudget.empty(),
                    FIXED_NOW.minusSeconds(7200), FIXED_NOW.plusSeconds(3600), SellerType.MERCHANT.name()), -1);
            tx.save(new TradeOrder("ord-closed", 0, "buyer-1", "m-1", "WHOLESALE", List.of(line), 10000L, 0L, 10000L,
                    delivery, "payee-1", "CLOSED", "UNPAID", Map.of(), Map.of(), RefundBudget.empty(),
                    FIXED_NOW.minusSeconds(900000), FIXED_NOW.minusSeconds(800000), SellerType.MERCHANT.name()), -1);

            tx.save(new PaymentOrder("pay-pend", 0, "buyer-1", "m-1", "ord-closing", "BANK", "payee-1", 10000L,
                    "PENDING", "ext-1", FIXED_NOW, 0L), -1);
            tx.save(new PaymentVoucher("vou-1", 0, "buyer-1", "m-1", "pay-pend", List.of("ev-1"), "BANK-REF-1",
                    "SUBMITTED", "", "", FIXED_NOW), -1);

            tx.save(new RefundOrder("ref-req", 0, "buyer-1", "m-1", "ord-active", "pay-pend", "as-1", 1000L,
                    "REQUESTED", "", null, "op-1", null, null, null, "BANK", ""), -1);
            tx.save(new RefundOrder("ref-abn", 0, "buyer-1", "m-1", "ord-active", "pay-pend", "as-2", 1000L,
                    "ABNORMAL", "", null, "op-1", null, null, null, "BANK", ""), -1);
            tx.save(new RefundOrder("ref-ok", 0, "buyer-1", "m-1", "ord-active", "pay-pend", "as-3", 1000L,
                    "SUCCEEDED", "ext-r-1", FIXED_NOW, "op-1", "fin-1", FIXED_NOW, FIXED_NOW, "BANK", "SUCCESS"), -1);

            // Invoices: 1 ISSUED (skipped), 1 REQUESTED, 1 RED_FLUSH_REQUIRED, 1 RED_FLUSH_PENDING_VERIFICATION,
            // 1 RED_FLUSHED unverified legacy (counts), 1 RED_FLUSHED verified full red (does not count)
            tx.save(invoice("inv-issued", "ISSUED", "B1", "", List.of()), -1);
            tx.save(invoice("inv-req", "REQUESTED", "", "", List.of()), -1);
            tx.save(invoice("inv-rfr", "RED_FLUSH_REQUIRED", "B2", "", List.of()), -1);
            tx.save(invoice("inv-rfpv", "RED_FLUSH_PENDING_VERIFICATION", "B3", "R3", List.of()), -1);
            tx.save(invoice("inv-rf-legacy", "RED_FLUSHED", "B4", "R4", List.of()), -1);
            var verifiedRed = new TaxInvoiceDocument("R5", "B5", "ev-r5", 10000L, "fin-1", FIXED_NOW,
                    "fin-1", FIXED_NOW);
            tx.save(invoice("inv-rf-ok", "RED_FLUSHED", "B5", "R5", List.of(verifiedRed)), -1);

            tx.save(new Merchant("m-1", 0, "owner-1", "商家A", "LIC-1", Set.of("hardware"),
                    Map.of("owner-1", Set.of("OWNER")), "ACTIVE", "", "payee-1", false, SellerType.MERCHANT), -1);
            tx.save(new Merchant("m-2", 0, "owner-2", "商家B", "LIC-2", Set.of("hardware"),
                    Map.of("owner-2", Set.of("OWNER")), "APPLIED", "", "payee-2", false, SellerType.MERCHANT), -1);
            tx.save(new Merchant("m-3", 0, "owner-3", "商家C", "LIC-3", Set.of("hardware"),
                    Map.of("owner-3", Set.of("OWNER")), "SUSPENDED", "", "payee-3", false, SellerType.MERCHANT), -1);

            tx.save(new InventoryItem("lot-1", 0, "m-1", 5, 0, 0, false), -1);
            tx.save(new ClearanceLot("lot-1", 0, "m-1", "可看货清仓批", "hardware", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-DASH-1", "配件箱", 5, "箱")), 10000L, true,
                    new Disclosure("USED_EQUIPMENT", "无明显瑕疵", 2024, "杭州", List.of("ev-lot-1"),
                            "现场点交", "现状交接", "v1"),
                    Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400 * 7),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "PUBLISHED", "ok", FIXED_NOW, "lot-1"), -1);
            tx.save(new Appointment("apt-1", 0, "buyer-1", "m-1", "lot-1", FIXED_NOW.plusSeconds(86400),
                    "看货", "REQUESTED", ""), -1);
            tx.save(new Appointment("apt-2", 0, "buyer-1", "m-1", "lot-1", FIXED_NOW.plusSeconds(86400),
                    "看货", "ACCEPTED", "已确认"), -1);

            tx.save(afterSales("as-disp", "DISPUTED"), -1);
            tx.save(afterSales("as-app", "APPLIED"), -1);
            tx.save(afterSales("as-ret", "RETURN_IN_TRANSIT"), -1);
            tx.save(afterSales("as-closed", "CLOSED"), -1);
            return null;
        });
    }

    private static InvoiceRequest invoice(
            String id, String state, String blueNo, String redNo, List<TaxInvoiceDocument> history) {
        boolean hasBlue = !blueNo.isEmpty();
        boolean hasRed = !redNo.isEmpty();
        boolean redPhase = state.startsWith("RED_FLUSH");
        return new InvoiceRequest(id, 0, "buyer-1", "m-1", "ord-" + id, 10000L, "NORMAL", "ENTERPRISE",
                "测试企业", "91330100MA00000000", "a@b.com", "", "", "", "", state,
                blueNo, hasBlue ? "ev-blue-" + id : "", hasBlue ? "fin-1" : "", hasBlue ? FIXED_NOW : null,
                "", redPhase ? "退款需红冲" : "", redNo, hasRed ? "ev-red-" + id : "",
                hasRed ? "fin-1" : "", hasRed ? FIXED_NOW : null, FIXED_NOW, FIXED_NOW, history, true);
    }

    private static AfterSalesCase afterSales(String id, String state) {
        return afterSalesForOwner("buyer-1", id, state);
    }

    private static AfterSalesCase afterSalesForOwner(String ownerId, String id, String state) {
        return new AfterSalesCase(id, 0, ownerId, "m-1", "ord-active", "REFUND_ONLY",
                new RefundBudget.Allocation(Map.of("line-1", 1), Map.of("line-1", 1000L), 0L), "质量问题",
                List.of("ev-as-" + id), state, "", "", "", FIXED_NOW, FIXED_NOW.plusSeconds(86400), List.of(),
                null, Map.of());
    }

    private static void seedBuyerIsolationAndThousandOrdersFixtures(MemoryUnitOfWork uow) {
        uow.transact(tx -> {
            var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 2, 10000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var delivery = new Delivery(DeliveryMethod.SHIP, "李四", "13800001111", "杭州市萧山区", "");
            var disc = new Disclosure("USED_EQUIPMENT", "无明显瑕疵", 2024, "杭州", List.of("ev-lot-b"),
                    "现场点交", "现状交接", "v1");

            tx.save(new InventoryItem("lot-valid", 0, "m-1", 50, 0, 0, false), -1);
            tx.save(new ClearanceLot("lot-valid", 0L, "m-1", "有效清仓批", "hardware", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-B-1", "配件箱", 50, "箱")), 10000L, true,
                    disc, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400L * 7),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "PUBLISHED", "ok", FIXED_NOW, "lot-valid"), -1);

            tx.save(new InventoryItem("lot-revised", 0, "m-1", 50, 0, 0, false), -1);
            tx.save(new ClearanceLot("lot-revised", 0L, "m-1", "已改版清仓批", "hardware", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-B-2", "配件箱", 50, "箱")), 10000L, true,
                    disc, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400L * 7),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "PUBLISHED", "ok", FIXED_NOW, "lot-revised"), -1);
            tx.save(new ClearanceLot("lot-revised", 1L, "m-1", "已改版清仓批", "hardware", "PIECE",
                    List.of(new ClearanceLot.AssetLine("AST-B-2", "配件箱", 50, "箱")), 12000L, true,
                    disc, Set.of(DeliveryMethod.SHIP), 0L, FIXED_NOW.plusSeconds(86400L * 7),
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null, "PUBLISHED", "ok", FIXED_NOW, "lot-revised"), 0L);

            // 800 orders for buyer-scale-a (exceeding 40 pages at 20/page; old 16-page loop would truncate!)
            for (int i = 0; i < 800; i++) {
                String state;
                String payState;
                Instant createdAt;
                if (i < 210) {
                    state = "PENDING_PAYMENT";
                    payState = "UNPAID";
                    createdAt = FIXED_NOW.minusSeconds(3600L + i);
                } else if (i < 400) {
                    state = "ACTIVE";
                    payState = "PAID";
                    createdAt = FIXED_NOW.minusSeconds(7200L + i);
                } else if (i < 680) {
                    state = "COMPLETED";
                    payState = "PAID";
                    createdAt = FIXED_NOW.minusSeconds(45L * 86400L + i);
                } else {
                    state = "CANCELLED";
                    payState = "UNPAID";
                    createdAt = FIXED_NOW.minusSeconds(10800L + i);
                }
                tx.save(new TradeOrder("ord-a-" + i, 0, "buyer-scale-a", "m-1", "WHOLESALE", List.of(line),
                        10000L, 0L, 10000L, delivery, "payee-1", state, payState, Map.of(), Map.of(),
                        RefundBudget.empty(), createdAt, createdAt.plusSeconds(3600L), SellerType.MERCHANT.name()), -1);
            }

            // 250 orders for buyer-scale-b (total >1,050 orders in table)
            for (int i = 0; i < 250; i++) {
                String state = i < 99 ? "PENDING_PAYMENT" : "ACTIVE";
                String payState = i < 99 ? "UNPAID" : "PAID";
                Instant createdAt = FIXED_NOW.minusSeconds(1800L + i);
                tx.save(new TradeOrder("ord-b-" + i, 0, "buyer-scale-b", "m-1", "WHOLESALE", List.of(line),
                        10000L, 0L, 10000L, delivery, "payee-1", state, payState, Map.of(), Map.of(),
                        RefundBudget.empty(), createdAt, createdAt.plusSeconds(3600L), SellerType.MERCHANT.name()), -1);
            }

            // Buyer A quotations: 3 actionable + 4 excluded (expired ISSUED, CONSUMED, WITHDRAWN, lot revised)
            tx.save(new Quotation("q-a-req", 0, "buyer-scale-a", "m-1", "lot-valid", 0L, "PIECE", 2, 18000L,
                    "求优惠", "REQUESTED", null, null, FIXED_NOW.minusSeconds(600)), -1);
            tx.save(new Quotation("q-a-iss-ok", 0, "buyer-scale-a", "m-1", "lot-valid", 0L, "PIECE", 2, 17000L,
                    "求优惠", "ISSUED", FIXED_NOW.plusSeconds(3600), null, FIXED_NOW.minusSeconds(600)), -1);
            tx.save(new Quotation("q-a-acc-ok", 0, "buyer-scale-a", "m-1", "lot-valid", 0L, "PIECE", 2, 17000L,
                    "求优惠", "ACCEPTED", FIXED_NOW.plusSeconds(3600), null, FIXED_NOW.minusSeconds(600)), -1);
            tx.save(new Quotation("q-a-iss-expired", 0, "buyer-scale-a", "m-1", "lot-valid", 0L, "PIECE", 2, 17000L,
                    "已过期报价", "ISSUED", FIXED_NOW.minusSeconds(1), null, FIXED_NOW.minusSeconds(7200)), -1);
            tx.save(new Quotation("q-a-consumed", 0, "buyer-scale-a", "m-1", "lot-valid", 0L, "PIECE", 2, 17000L,
                    "已下单", "CONSUMED", FIXED_NOW.plusSeconds(3600), "ord-a-1", FIXED_NOW.minusSeconds(7200)), -1);
            tx.save(new Quotation("q-a-withdrawn", 0, "buyer-scale-a", "m-1", "lot-valid", 0L, "PIECE", 2, 17000L,
                    "已撤回", "WITHDRAWN", null, null, FIXED_NOW.minusSeconds(7200)), -1);
            tx.save(new Quotation("q-a-lot-revised", 0, "buyer-scale-a", "m-1", "lot-revised", 0L, "PIECE", 2, 18000L,
                    "旧版本批次", "REQUESTED", null, null, FIXED_NOW.minusSeconds(7200)), -1);

            // Buyer B quotation
            tx.save(new Quotation("q-b-req", 0, "buyer-scale-b", "m-1", "lot-valid", 0L, "PIECE", 1, 9000L,
                    "B买家询价", "REQUESTED", null, null, FIXED_NOW.minusSeconds(300)), -1);

            // Buyer A appointments: 2 active (REQUESTED, ACCEPTED) + 2 terminal (DECLINED, CANCELLED)
            tx.save(new Appointment("apt-a-req", 0, "buyer-scale-a", "m-1", "lot-valid",
                    FIXED_NOW.plusSeconds(86400), "预约1", "REQUESTED", ""), -1);
            tx.save(new Appointment("apt-a-acc", 0, "buyer-scale-a", "m-1", "lot-valid",
                    FIXED_NOW.plusSeconds(86400), "预约2", "ACCEPTED", "欢迎"), -1);
            tx.save(new Appointment("apt-a-dec", 0, "buyer-scale-a", "m-1", "lot-valid",
                    FIXED_NOW.plusSeconds(86400), "预约3", "DECLINED", "不便"), -1);
            tx.save(new Appointment("apt-a-can", 0, "buyer-scale-a", "m-1", "lot-valid",
                    FIXED_NOW.plusSeconds(86400), "预约4", "CANCELLED", ""), -1);
            tx.save(new Appointment("apt-b-req", 0, "buyer-scale-b", "m-1", "lot-valid",
                    FIXED_NOW.plusSeconds(86400), "B预约", "REQUESTED", ""), -1);

            // Buyer A aftersales: 4 active + 3 inactive
            tx.save(afterSalesForOwner("buyer-scale-a", "as-a-1", "APPLIED"), -1);
            tx.save(afterSalesForOwner("buyer-scale-a", "as-a-2", "DISPUTED"), -1);
            tx.save(afterSalesForOwner("buyer-scale-a", "as-a-3", "RETURN_IN_TRANSIT"), -1);
            tx.save(afterSalesForOwner("buyer-scale-a", "as-a-4", "REFUNDING"), -1);
            tx.save(afterSalesForOwner("buyer-scale-a", "as-a-5", "REFUNDED"), -1);
            tx.save(afterSalesForOwner("buyer-scale-a", "as-a-6", "CLOSED"), -1);
            tx.save(afterSalesForOwner("buyer-scale-a", "as-a-7", "REJECTED"), -1);
            tx.save(afterSalesForOwner("buyer-scale-b", "as-b-1", "APPLIED"), -1);
            return null;
        });
    }

    private static ReadOnlyCaseRuntime recordingReadOnlyRuntime(
            MemoryUnitOfWork uow, List<String> queryLog, List<String> countLog, List<String> projectionLog) {
        return recordingReadOnlyRuntime(uow, queryLog, countLog, projectionLog, Settings.local());
    }

    private static ReadOnlyCaseRuntime recordingReadOnlyRuntime(
            MemoryUnitOfWork uow,
            List<String> queryLog,
            List<String> countLog,
            List<String> projectionLog,
            Settings settings) {
        var codec = new StrictJacksonJsonCodec();
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var validation = new CommandValidation(new AccessPolicy(clock, uow.userRoleStore()), settings);
        return new ReadOnlyCaseRuntime() {
            @Override
            public Instant now() {
                return FIXED_NOW;
            }

            @Override
            public Codec codec() {
                return codec;
            }

            @Override
            public SecurityPort security() {
                return security;
            }

            @Override
            public Clock clock() {
                return clock;
            }

            @Override
            public Settings settings() {
                return settings;
            }

            @Override
            public CommandValidation validation() {
                return validation;
            }

            @Override
            public DiagnosticLogPort log() {
                return DiagnosticLogPort.NOOP;
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return uow.readOnly(tx -> work.apply(new ReadRepository() {
                    @Override
                    public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                        return tx.find(type, id);
                    }

                    @Override
                    public <A extends Aggregate> Map<String, A> findAll(Class<A> type,
                            java.util.Collection<String> ids) {
                        return tx.findAll(type, ids);
                    }

                    @Override
                    public <A extends Aggregate> Map<String, Long> countByMerchant(
                            Class<A> type, Set<String> merchantIds, String state) {
                        return tx.countByMerchant(type, merchantIds, state);
                    }

                    @Override
                    public <A extends Aggregate> Map<String, Long> countByState(Class<A> type, String merchantId) {
                        countLog.add(type.getSimpleName() + ":" + merchantId);
                        return tx.countByState(type, merchantId);
                    }

                    @Override
                    public <A extends Aggregate> Map<String, Long> countByStates(
                            Class<A> type, String merchantId, Set<String> states) {
                        countLog.add(type.getSimpleName() + ":" + merchantId);
                        return tx.countByStates(type, merchantId, states);
                    }

                    @Override
                    public Optional<PlatformInvoiceQueueSummary> summarizePlatformInvoiceQueues() {
                        projectionLog.add("summarizePlatformInvoiceQueues");
                        return tx.summarizePlatformInvoiceQueues();
                    }

                    @Override
                    public Optional<Long> countUnresolvedReconciliationMismatches() {
                        projectionLog.add("countUnresolvedReconciliationMismatches");
                        return tx.countUnresolvedReconciliationMismatches();
                    }

                    @Override
                    public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query query) {
                        queryLog.add(type.getSimpleName() + ":" + query.state());
                        return tx.query(type, query);
                    }

                    @Override
                    public Optional<TradeDashboardSummary> summarizeTradeDashboard(
                            String merchantId,
                            Instant windowStart,
                            Instant windowEnd,
                            boolean includeOrders,
                            boolean includePendingShipments,
                            boolean includeFinance) {
                        projectionLog.add("summarizeTradeDashboard:" + merchantId);
                        return tx.summarizeTradeDashboard(
                                merchantId, windowStart, windowEnd,
                                includeOrders, includePendingShipments, includeFinance);
                    }

                    @Override
                    public Optional<CatalogDashboardSummary> summarizeCatalogDashboard(
                            String merchantId, Instant activeAt) {
                        projectionLog.add("summarizeCatalogDashboard:" + merchantId);
                        return tx.summarizeCatalogDashboard(merchantId, activeAt);
                    }

                    @Override
                    public Optional<Long> countActionablePendingQuotes(String merchantId, Instant activeAt) {
                        projectionLog.add("countActionablePendingQuotes:" + merchantId);
                        return tx.countActionablePendingQuotes(merchantId, activeAt);
                    }

                    @Override
                    public Optional<Long> countActionablePendingAppointments(String merchantId, Instant activeAt) {
                        projectionLog.add("countActionablePendingAppointments:" + merchantId);
                        return tx.countActionablePendingAppointments(merchantId, activeAt);
                    }

                    @Override
                    public Optional<BuyerDashboardSummary> summarizeBuyerDashboard(
                            String buyerId, Instant windowStart, Instant activeAt) {
                        projectionLog.add("summarizeBuyerDashboard:" + buyerId);
                        return tx.summarizeBuyerDashboard(buyerId, windowStart, activeAt);
                    }
                }));
            }
        };
    }

    private static ReadOnlyCaseRuntime emptyProjectionRuntime(MemoryUnitOfWork uow) {
        var codec = new StrictJacksonJsonCodec();
        var security = new SecurityAdapter("0123456789abcdef0123456789abcdef");
        var clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        var settings = Settings.local();
        var validation = new CommandValidation(new AccessPolicy(clock, uow.userRoleStore()), settings);
        return new ReadOnlyCaseRuntime() {
            @Override
            public Instant now() {
                return FIXED_NOW;
            }

            @Override
            public Codec codec() {
                return codec;
            }

            @Override
            public SecurityPort security() {
                return security;
            }

            @Override
            public Clock clock() {
                return clock;
            }

            @Override
            public Settings settings() {
                return settings;
            }

            @Override
            public CommandValidation validation() {
                return validation;
            }

            @Override
            public DiagnosticLogPort log() {
                return DiagnosticLogPort.NOOP;
            }

            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return uow.readOnly(tx -> work.apply(new ReadRepository() {
                    @Override
                    public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                        return tx.find(type, id);
                    }

                    @Override
                    public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query query) {
                        return tx.query(type, query);
                    }
                }));
            }
        };
    }

    private static final class StubAuth implements ActorAuthorization {
        private final Set<String> platformPerms;
        private final Set<String> merchantPerms;

        private StubAuth(Set<String> platformPerms, Set<String> merchantPerms) {
            this.platformPerms = platformPerms;
            this.merchantPerms = merchantPerms;
        }

        @Override
        public UserAccount user(ReadRepository tx, Actor actor) {
            return new UserAccount(actor.userId(), 0, actor.userId(), "hash", "wx", Set.of("STAFF"), true);
        }

        @Override
        public UserAccount lockActiveUser(Repository tx, Actor actor) {
            throw new UnsupportedOperationException();
        }

        @Override
        public void role(ReadRepository tx, Actor actor, String role) {
        }

        @Override
        public void platform(ReadRepository tx, Actor actor, String permission) {
        }

        @Override
        public void platformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
        }

        @Override
        public void requirePlatformAnyForPublication(Repository tx, Actor actor, Set<String> permissions) {
            throw new UnsupportedOperationException();
        }

        @Override
        public boolean hasPlatformPermission(ReadRepository tx, Actor actor, String permission) {
            return platformPerms.contains(permission);
        }

        @Override
        public boolean hasPlatformAny(ReadRepository tx, Actor actor, Set<String> permissions) {
            return permissions.stream().anyMatch(platformPerms::contains);
        }

        @Override
        public Set<String> platformPermissions(ReadRepository tx, Actor actor) {
            return platformPerms;
        }

        @Override
        public Set<String> platformRoles(ReadRepository tx, Actor actor) {
            return Set.of();
        }

        @Override
        public Set<String> platformRolesForUser(ReadRepository tx, String userId) {
            return Set.of();
        }

        @Override
        public Merchant merchant(ReadRepository tx, Actor actor, String id, String permission) {
            throw new UnsupportedOperationException();
        }

        @Override
        public Merchant merchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            throw new UnsupportedOperationException();
        }

        @Override
        public boolean hasMerchantPermission(ReadRepository tx, Actor actor, String id, String permission) {
            return merchantPerms.contains(permission);
        }

        @Override
        public boolean hasMerchantAny(ReadRepository tx, Actor actor, String id, Set<String> permissions) {
            return permissions.stream().anyMatch(merchantPerms::contains);
        }

        @Override
        public Set<String> merchantPermissions(ReadRepository tx, Actor actor, String id) {
            return merchantPerms;
        }

        @Override
        public Set<String> merchantRoles(ReadRepository tx, Actor actor, String id) {
            return Set.of();
        }

        @Override
        public Set<String> merchantRolesForUser(ReadRepository tx, String userId, String id) {
            return Set.of();
        }

        @Override
        public boolean isMerchantMember(ReadRepository tx, Actor actor, String id) {
            return !merchantPerms.isEmpty();
        }

        @Override
        public long permissionRevision(ReadRepository tx, String scopeType, String scopeId) {
            return 0L;
        }

        @Override
        public AccessContext accessContext(ReadRepository tx, Actor actor) {
            throw new UnsupportedOperationException();
        }

        @Override
        public Supplier supplier(ReadRepository tx, Actor actor, String supplierId) {
            throw new UnsupportedOperationException();
        }

        @Override
        public boolean isActiveSupplierMember(ReadRepository tx, Actor actor, String supplierId) {
            return false;
        }

        @Override
        public Set<String> activeSupplierIds(ReadRepository tx, Actor actor) {
            return Set.of();
        }

        @Override
        public void owner(Actor actor, Aggregate value) {
        }
    }
}
