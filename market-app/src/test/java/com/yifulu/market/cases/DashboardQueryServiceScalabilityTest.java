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
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.adapter.port.SecurityPort;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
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
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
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

            // 交易看板统一走 summarizeTradeDashboard 投影，纯状态计数聚合走 countByState，零全量快照扫描
            assertFalse(queryLog.contains("TradeOrder:null"), "Verifier-only role should not scan TradeOrder payloads");
            assertFalse(queryLog.contains("RefundOrder:null"),
                    "Verifier-only role should not scan RefundOrder payloads");
            assertFalse(queryLog.contains("PaymentOrder:PENDING"), "Pending payment count should use countByState");
            assertFalse(queryLog.contains("PaymentVoucher:SUBMITTED"), "Bank voucher count should use countByState");
            assertFalse(queryLog.contains("Merchant:null"), "Merchant state counts should use countByState");
            assertFalse(queryLog.contains("AfterSalesCase:DISPUTED"), "AfterSales count should use countByState");
            assertFalse(queryLog.contains("InvoiceRequest:null"),
                    "Invoice scan must narrow to RED_FLUSHED instead of scanning ISSUED/REJECTED");
            assertTrue(queryLog.contains("InvoiceRequest:RED_FLUSHED"));
            assertTrue(projectionLog.contains("summarizeTradeDashboard:null"));
            assertTrue(countLog.contains("Merchant:null"));
            assertTrue(countLog.contains("PaymentOrder:null"));
            assertTrue(countLog.contains("PaymentVoucher:null"));
            assertTrue(countLog.contains("RefundOrder:null"));
            assertTrue(countLog.contains("InvoiceRequest:null"));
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
            assertTrue(countLog.contains("Reconciliation:null"));
            assertFalse(queryLog.contains("Reconciliation:null"),
                    "All-matched reconciliation history must not scan Reconciliation payloads");
            assertFalse(queryLog.contains("Reconciliation:MISMATCH_DETECTED"),
                    "Zero MISMATCH_DETECTED state count must skip Reconciliation queries completely");

            // Add an out-of-window MISMATCH_DETECTED (20d ago): 7d window must still skip scanning MATCHED rows!
            uow.transact(tx -> {
                Instant oldEnd = FIXED_NOW.minusSeconds(20L * 86400L);
                tx.save(new Reconciliation("rec-old-mis", 0, "fin-1", "m-1", oldEnd,
                        "stmt-old-mis", List.of("DIFF:1"), 4, oldEnd.minusSeconds(3600L), oldEnd,
                        "BANK", "payee-1", 4, 0, "MISMATCH_DETECTED"), -1);
                return null;
            });
            queryLog.clear();
            countLog.clear();
            Map<String, Object> oldMismatch = service.dashboard(new Actor("recon-1"), "platform", null, "7d");
            assertEquals(0L, oldMismatch.get("reconciliationMismatches"));
            assertTrue(queryLog.contains("Reconciliation:MISMATCH_DETECTED"));
            assertFalse(queryLog.contains("Reconciliation:MATCHED"),
                    "Out-of-window mismatch must not trigger scanning historical MATCHED reconciliations");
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
        return new AfterSalesCase(id, 0, "buyer-1", "m-1", "ord-active", "REFUND_ONLY",
                new RefundBudget.Allocation(Map.of("line-1", 1), Map.of("line-1", 1000L), 0L), "质量问题",
                List.of("ev-as-" + id), state, "", "", "", FIXED_NOW, FIXED_NOW.plusSeconds(86400), List.of(),
                null, Map.of());
    }

    private static ReadOnlyCaseRuntime recordingReadOnlyRuntime(
            MemoryUnitOfWork uow, List<String> queryLog, List<String> countLog, List<String> projectionLog) {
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
