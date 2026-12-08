package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.DashboardQueryService;
import com.yifulu.market.cases.ReconciliationCases;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository.CatalogQuery;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * T24 (#304, #305, #306, #307) 第一性原理投影下推与回退不变量验证：
 * <ol>
 *   <li>#306 窗口对账在 600 笔历史支付 + 100 笔历史退款下仅按事实索引拉取窗口及跨期/冲正关联聚合，零全量快照扫描；漂移时平滑回退且结果完全一致；</li>
 *   <li>#304 平台与商家经营看板下推 {@code catalog_projection} 与 {@code Reconciliation} 状态计数，零挂牌/清仓批次/正常库存/全匹配对账单快照扫描，严守细粒度权限裁剪、过期清仓剔除与孤儿库存回退；</li>
 *   <li>#305/#307 缺失 V9 索引（MySQL errorCode=1176）时全部 {@code FORCE INDEX}/{@code USE INDEX} 查询无感降级。</li>
 * </ol>
 */
class T24ProjectionAndReconcilePerfTest {
    private static final Instant NOW = Instant.parse("2026-06-15T10:00:00Z");
    private static final String SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    void windowedReconciliationLoadsOnlyWindowAndExceptionCandidatesAndFallsBackOnDrift() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new FullProjectionJdbcHarness();

        Instant windowEnd = NOW.minusSeconds(3600);
        Instant windowStart = windowEnd.minusSeconds(86400);
        String adminId = "fin-admin";
        String merchantId = "m-recon";

        try (var jdbc = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            var baseAuth = List.<Aggregate>of(
                    new UserAccount(adminId, 0, adminId, "hash", "", Set.of("STAFF"), true),
                    new Merchant(merchantId, 0, adminId, "对账商家", "LIC-REC", Set.of("hardware"),
                            Map.of(adminId, Set.of("OWNER")), "ACTIVE", "", "payee-1", false, SellerType.MERCHANT),
                    new RoleDefinition("r-fin", 0, "PLATFORM", "", "FIN", "Finance",
                            Set.of("platform.reconciliation.read"), true),
                    new RoleBinding("b-fin", 0, adminId, "PLATFORM", "", "r-fin", true));
            seedAll(jdbc, baseAuth);
            seedAll(oracle, baseAuth);

            var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金标准件", 1, 10000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var delivery = new Delivery(DeliveryMethod.SHIP, "对账买家", "13800000000", "杭州市余杭区", "");
            var statementRows = new ArrayList<ScalarRequests.StatementRow>();

            // 1) 585 historical SUCCEEDED payments + 97 historical SUCCEEDED refunds outside the 24h window (2d..30d ago)
            var historicalBatch = new ArrayList<Aggregate>();
            PaymentOrder crossPeriodParentPayment = null;
            TradeOrder crossPeriodOrder = null;
            for (int i = 0; i < 585; i++) {
                Instant ts = windowStart.minusSeconds(7200L + (long) i * 3600L);
                String oid = String.format("ord-hist-%04d", i);
                String pid = String.format("pay-hist-%04d", i);
                var ord = new TradeOrder(oid, 0, "buyer-1", merchantId, "WHOLESALE", List.of(line),
                        10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                        RefundBudget.empty(), ts, ts.plusSeconds(3600), SellerType.MERCHANT.name());
                var pay = new PaymentOrder(pid, 0, "buyer-1", merchantId, oid,
                        "BANK", "payee-1", 10000L, "SUCCEEDED", "ext-hist-" + i, ts, 0L);
                historicalBatch.add(ord);
                historicalBatch.add(pay);
                if (i == 10) {
                    crossPeriodOrder = ord;
                    crossPeriodParentPayment = pay;
                }
                if (i < 97) {
                    historicalBatch.add(new RefundOrder(String.format("ref-hist-%04d", i), 0, "buyer-1", merchantId,
                            oid, pid, "as-hist-" + i, 2000L, "SUCCEEDED", "rext-hist-" + i, ts.plusSeconds(300),
                            "op-1", "fin-1", ts.plusSeconds(100), ts.plusSeconds(300), "BANK", "SUCCESS"));
                }
            }
            seedInChunks(jdbc, historicalBatch, 200);
            seedInChunks(oracle, historicalBatch, 200);

            // 2) 15 window SUCCEEDED payments inside [windowStart, windowEnd):
            //    14 normal PAID orders + 1 PAYMENT_EXCEPTION order resolved by a late-payment reversal refund!
            var winLine = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金标准件", 1, 12000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var excLine = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金标准件", 1, 15000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var windowBatch = new ArrayList<Aggregate>();
            for (int i = 0; i < 14; i++) {
                Instant paidAt = windowStart.plusSeconds(600L + i * 1800L);
                String oid = String.format("ord-win-%02d", i);
                String pid = String.format("pay-win-%02d", i);
                String tradeNo = "ext-win-" + i;
                windowBatch.add(new TradeOrder(oid, 0, "buyer-1", merchantId, "WHOLESALE", List.of(winLine),
                        12000L, 0L, 12000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                        RefundBudget.empty(), paidAt.minusSeconds(60), paidAt.plusSeconds(3600),
                        SellerType.MERCHANT.name()));
                windowBatch.add(new PaymentOrder(pid, 0, "buyer-1", merchantId, oid,
                        "BANK", "payee-1", 12000L, "SUCCEEDED", tradeNo, paidAt, 0L));
                statementRows.add(new ScalarRequests.StatementRow(
                        tradeNo, 12000L, 0L, "PAYMENT", "BANK", "payee-1", null, paidAt));
            }

            // 15th window payment: PAYMENT_EXCEPTION order resolved by late-payment reversal refund (afterSalesId == null)
            Instant excPaidAt = windowStart.plusSeconds(40000L);
            Instant excRevAt = excPaidAt.plusSeconds(1200L);
            var excOrder = new TradeOrder("ord-win-exc", 0, "buyer-1", merchantId, "WHOLESALE", List.of(excLine),
                    15000L, 0L, 15000L, delivery, "payee-1", "PAYMENT_EXCEPTION", "REFUNDED_EXCEPTION",
                    Map.of(), Map.of(), RefundBudget.empty(), excPaidAt.minusSeconds(3600),
                    excPaidAt.minusSeconds(1800), SellerType.MERCHANT.name());
            var excPayment = new PaymentOrder("pay-win-exc", 0, "buyer-1", merchantId, excOrder.id(),
                    "BANK", "payee-1", 15000L, "SUCCEEDED", "ext-win-exc", excPaidAt, 0L);
            var excReversalRefund = new RefundOrder("ref-win-exc-rev", 0, "buyer-1", merchantId, excOrder.id(),
                    excPayment.id(), null, 15000L, "SUCCEEDED", "rext-win-exc", excRevAt,
                    "fin-maker", "fin-checker", excRevAt.minusSeconds(60), excRevAt, "BANK", "SUCCESS");
            windowBatch.add(excOrder);
            windowBatch.add(excPayment);
            windowBatch.add(excReversalRefund);
            statementRows.add(new ScalarRequests.StatementRow(
                    "ext-win-exc", 15000L, 0L, "PAYMENT", "BANK", "payee-1", null, excPaidAt));
            statementRows.add(new ScalarRequests.StatementRow(
                    "ext-win-exc", 0L, 15000L, "REFUND", "BANK", "payee-1", "rext-win-exc", excRevAt));

            // 2 after-sales refunds inside [windowStart, windowEnd): 1 same-window, 1 cross-period parent payment!
            Instant sameWinRefAt = windowStart.plusSeconds(50000L);
            windowBatch.add(new RefundOrder("ref-win-same", 0, "buyer-1", merchantId, "ord-win-00",
                    "pay-win-00", "as-win-1", 3000L, "SUCCEEDED", "rext-win-same", sameWinRefAt,
                    "op-1", "fin-1", sameWinRefAt.minusSeconds(60), sameWinRefAt, "BANK", "SUCCESS"));
            statementRows.add(new ScalarRequests.StatementRow(
                    "ext-win-0", 0L, 3000L, "REFUND", "BANK", "payee-1", "rext-win-same", sameWinRefAt));

            Objects.requireNonNull(crossPeriodOrder);
            Objects.requireNonNull(crossPeriodParentPayment);
            Instant crossWinRefAt = windowStart.plusSeconds(55000L);
            windowBatch.add(new RefundOrder("ref-win-cross", 0, "buyer-1", merchantId, crossPeriodOrder.id(),
                    crossPeriodParentPayment.id(), "as-win-cross", 4000L, "SUCCEEDED", "rext-win-cross", crossWinRefAt,
                    "op-1", "fin-1", crossWinRefAt.minusSeconds(60), crossWinRefAt, "BANK", "SUCCESS"));
            statementRows.add(new ScalarRequests.StatementRow(
                    crossPeriodParentPayment.providerTradeNo(), 0L, 4000L, "REFUND", "BANK", "payee-1",
                    "rext-win-cross", crossWinRefAt));

            seedAll(jdbc, windowBatch);
            seedAll(oracle, windowBatch);
            jdbc.prepareCatalog();

            assertEquals(600, harness.paymentFacts.size());
            assertEquals(100, harness.refundFacts.size());

            harness.resetCounters();
            var jdbcRecon = reconciliationCases(jdbc, codec);
            var oracleRecon = reconciliationCases(oracle, codec);
            var command = new ScalarRequests.Reconcile(
                    merchantId, "stmt-24h-t24", statementRows, windowStart, windowEnd, "BANK", "payee-1");

            Reconciliation projectedResult = jdbcRecon.reconcile(new Actor(adminId), "idem-proj-1", command);
            Reconciliation expectedResult = oracleRecon.reconcile(new Actor(adminId), "idem-ora-1", command);

            assertEquals("MATCHED", projectedResult.status());
            assertEquals(expectedResult.status(), projectedResult.status());
            assertEquals(expectedResult.mismatches(), projectedResult.mismatches());
            assertEquals(15, projectedResult.comparedPayments());
            assertEquals(3, projectedResult.comparedRefunds());
            assertEquals(expectedResult.comparedRows(), projectedResult.comparedRows());

            // Must execute ZERO full-history query() scans on PaymentOrder or RefundOrder!
            assertEquals(0, harness.queryScanCount("PaymentOrder"),
                    "Windowed reconciliation must not execute PaymentOrder snapshot query() scans");
            assertEquals(0, harness.queryScanCount("RefundOrder"),
                    "Windowed reconciliation must not execute RefundOrder snapshot query() scans");
            // Must fetch ONLY the 15 window payments + 1 cross-period parent payment (16 vs 600), and 3 refunds (vs 100)!
            assertEquals(16, harness.findAllRowsFetched("PaymentOrder"),
                    "Must load only 15 window PaymentOrders + 1 cross-period parent PaymentOrder via findAll");
            assertEquals(3, harness.findAllRowsFetched("RefundOrder"),
                    "Must load only the 3 window/exception RefundOrders via findAll");

            // Simulate projection readiness/drift fallback (Optional.empty() -> full snapshot pagination):
            harness.dashboardReadyRow = false;
            harness.resetCounters();
            Reconciliation fallbackResult = jdbcRecon.reconcile(new Actor(adminId), "idem-fallback-2", command);
            assertEquals(projectedResult.status(), fallbackResult.status());
            assertEquals(projectedResult.mismatches(), fallbackResult.mismatches());
            assertEquals(projectedResult.comparedPayments(), fallbackResult.comparedPayments());
            assertEquals(projectedResult.comparedRefunds(), fallbackResult.comparedRefunds());
            assertTrue(harness.queryScanCount("PaymentOrder") >= 6,
                    "Fallback path must paginate historical PaymentOrder snapshots cleanly");
            assertTrue(harness.queryScanCount("RefundOrder") >= 1,
                    "Fallback path must paginate historical RefundOrder snapshots cleanly");
        }
    }

    @Test
    void dashboardEliminatesCatalogInventoryAndReconciliationPayloadScansAcrossPermissions() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new FullProjectionJdbcHarness();

        try (var jdbc = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            List<Aggregate> fixtures = buildDashboardCatalogAndReconcileFixtures();
            seedInChunks(jdbc, fixtures, 150);
            seedInChunks(oracle, fixtures, 150);
            jdbc.prepareCatalog();

            var jdbcDash = dashboardService(jdbc, codec);
            var oracleDash = dashboardService(oracle, codec);

            // 1) Platform full-access actor across all windows: 0 Listing/ClearanceLot/Reconciliation/Trade scans
            harness.resetCounters();
            for (String window : List.of("24h", "7d", "30d", "all")) {
                assertEquals(
                        oracleDash.dashboard(new Actor("admin-all"), "platform", null, window),
                        jdbcDash.dashboard(new Actor("admin-all"), "platform", null, window),
                        "Platform full-access parity failed for window=" + window);
            }
            assertEquals(0, harness.queryScanCount("Listing"));
            assertEquals(0, harness.queryScanCount("ClearanceLot"));
            assertEquals(0, harness.findAllRowsFetched("ClearanceLot"));
            assertEquals(0, harness.queryScanCount("Reconciliation"));
            assertEquals(0, harness.queryScanCount("TradeOrder"));
            assertEquals(0, harness.queryScanCount("PaymentOrder"));
            assertEquals(0, harness.queryScanCount("RefundOrder"));
            assertEquals(4, harness.succeededAcceptedPaymentsSqls.size());
            for (String sql : harness.succeededAcceptedPaymentsSqls) {
                assertTrue(sql.contains("FORCE INDEX (ix_dash_pay_state_paid_cov)"
                        + " STRAIGHT_JOIN dashboard_order_fact o FORCE INDEX (ix_dash_order_paid_join)"),
                        "Platform accepted-payments query must lock p -> o via STRAIGHT_JOIN: " + sql);
                assertFalse(sql.contains("INNER JOIN"),
                        "Platform accepted-payments query must not emit INNER JOIN: " + sql);
                assertFalse(sql.contains("WHERE p.merchant_id=?"),
                        "Platform accepted-payments query must not filter by merchant_id: " + sql);
            }

            // 2) Permission-scoped platform catalog reviewers (CLEARANCE-only vs WHOLESALE-only)
            harness.resetCounters();
            Map<String, Object> clearanceOnly = jdbcDash.dashboard(
                    new Actor("rev-clearance"), "platform", null, "7d");
            assertEquals(
                    oracleDash.dashboard(new Actor("rev-clearance"), "platform", null, "7d"),
                    clearanceOnly);
            assertFalse(clearanceOnly.containsKey("pendingWholesaleReviews"));
            assertFalse(clearanceOnly.containsKey("publishedWholesaleListings"));
            // m-1 has 1 active clearance + 2 expired clearance (at NOW and 1h ago); m-2 has 1 active clearance => 2 active!
            assertEquals(2L, clearanceOnly.get("publishedClearanceListings"));

            Map<String, Object> wholesaleOnly = jdbcDash.dashboard(
                    new Actor("rev-wholesale"), "platform", null, "7d");
            assertEquals(
                    oracleDash.dashboard(new Actor("rev-wholesale"), "platform", null, "7d"),
                    wholesaleOnly);
            assertFalse(wholesaleOnly.containsKey("pendingClearanceReviews"));
            assertFalse(wholesaleOnly.containsKey("publishedClearanceListings"));
            assertEquals(0, harness.queryScanCount("Listing"));
            assertEquals(0, harness.queryScanCount("ClearanceLot"));

            // 3) Merchant dashboard with catalog + inventory access: 0 Listing/ClearanceLot/InventoryItem scans
            harness.resetCounters();
            for (String window : List.of("24h", "7d", "30d", "all")) {
                assertEquals(
                        oracleDash.dashboard(new Actor("admin-all"), "merchant", "m-1", window),
                        jdbcDash.dashboard(new Actor("admin-all"), "merchant", "m-1", window),
                        "Merchant m-1 parity failed for window=" + window);
            }
            assertEquals(0, harness.queryScanCount("Listing"));
            assertEquals(0, harness.queryScanCount("ClearanceLot"));
            assertEquals(0, harness.queryScanCount("InventoryItem"));
            assertEquals(4, harness.succeededAcceptedPaymentsSqls.size());
            for (String sql : harness.succeededAcceptedPaymentsSqls) {
                assertTrue(sql.contains("FORCE INDEX (ix_dash_pay_merch_state_paid_cov)"
                        + " STRAIGHT_JOIN dashboard_order_fact o FORCE INDEX (ix_dash_order_paid_join)"),
                        "Merchant accepted-payments query must lock p -> o via STRAIGHT_JOIN: " + sql);
                assertTrue(sql.contains("WHERE p.merchant_id=?"),
                        "Merchant accepted-payments query must filter by merchant_id: " + sql);
                assertFalse(sql.contains("INNER JOIN"),
                        "Merchant accepted-payments query must not emit INNER JOIN: " + sql);
            }

            // 4) Orphan InventoryItem (stock without Listing) triggers safe fallback ONLY for lowStockItems
            var orphanLowStock = new InventoryItem("stk-orphan-low", 0, "m-1", 2, 0, 0, true);
            seedAll(jdbc, List.of(orphanLowStock));
            seedAll(oracle, List.of(orphanLowStock));
            harness.resetCounters();
            assertEquals(
                    oracleDash.dashboard(new Actor("admin-all"), "merchant", "m-1", "7d"),
                    jdbcDash.dashboard(new Actor("admin-all"), "merchant", "m-1", "7d"));
            assertEquals(0, harness.queryScanCount("Listing"),
                    "Orphan stock must not invalidate Listing catalog summary pushdown");
            assertEquals(1, harness.queryScanCount("InventoryItem"),
                    "Orphan stock must fall back cleanly to InventoryItem scan so lowStockItems stays exact");

            // 5) Out-of-window MISMATCH_DETECTED (20d ago) + superseded in-window MISMATCH_DETECTED on m-1
            Instant twentyDaysAgo = NOW.minusSeconds(20L * 86400L);
            var oldMismatch = new Reconciliation("rec-old-mis", 0, "admin-all", "m-2", twentyDaysAgo,
                    "stmt-old-mis", List.of("DIFF:OLD"), 3, twentyDaysAgo.minusSeconds(3600), twentyDaysAgo,
                    "BANK", "payee-2", 3, 0, "MISMATCH_DETECTED");
            seedAll(jdbc, List.of(oldMismatch));
            seedAll(oracle, List.of(oldMismatch));

            harness.resetCounters();
            assertEquals(
                    oracleDash.dashboard(new Actor("admin-all"), "platform", null, "7d"),
                    jdbcDash.dashboard(new Actor("admin-all"), "platform", null, "7d"));
            assertEquals(1, harness.queryScanByStateCount("Reconciliation", "MISMATCH_DETECTED"));
            assertEquals(0, harness.queryScanByStateCount("Reconciliation", "MATCHED"),
                    "Out-of-window mismatch must skip scanning all 200 historical MATCHED reconciliations");

            // In-window mismatch on m-1 superseded by a newer MATCHED report on m-1: must NOT scan m-2's 150 MATCHED rows!
            Instant winEnd = NOW.minusSeconds(7200L);
            Instant winStart = winEnd.minusSeconds(3600L);
            var m1Mismatch = new Reconciliation("rec-m1-mis", 0, "admin-all", "m-1", winEnd,
                    "stmt-m1-1", List.of("DIFF:M1"), 3, winStart, winEnd,
                    "BANK", "payee-1", 3, 0, "MISMATCH_DETECTED");
            var m1Resolved = new Reconciliation("rec-m1-ok", 0, "admin-all", "m-1", winEnd.plusSeconds(300L),
                    "stmt-m1-2", List.of(), 3, winStart, winEnd,
                    "BANK", "payee-1", 3, 0, "MATCHED");
            seedAll(jdbc, List.of(m1Mismatch, m1Resolved));
            seedAll(oracle, List.of(m1Mismatch, m1Resolved));

            harness.resetCounters();
            Map<String, Object> resolvedDash = jdbcDash.dashboard(new Actor("admin-all"), "platform", null, "7d");
            assertEquals(
                    oracleDash.dashboard(new Actor("admin-all"), "platform", null, "7d"),
                    resolvedDash);
            assertEquals(0L, resolvedDash.get("reconciliationMismatches"));
            assertTrue(harness.reconciliationRowsScanned() < 60,
                    "Merchant-scoped MATCHED resolution must skip m-2's 150 MATCHED reports, scanned="
                            + harness.reconciliationRowsScanned());
        }
    }

    @Test
    void missingV9IndexesErrorCode1176FallsBackSeamlesslyAcrossAllHintedQueries() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new FullProjectionJdbcHarness();

        try (var jdbc = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            List<Aggregate> fixtures = buildDashboardCatalogAndReconcileFixtures();
            seedInChunks(jdbc, fixtures, 150);
            seedInChunks(oracle, fixtures, 150);
            jdbc.prepareCatalog();

            // Simulate pre-V9 schema where FORCE INDEX / USE INDEX raises MySQL ER_KEY_DOES_NOT_EXIST (1176)
            harness.resetCounters();
            harness.rejectIndexHintsWith1176 = true;

            var jdbcDash = dashboardService(jdbc, codec);
            var oracleDash = dashboardService(oracle, codec);
            assertEquals(
                    oracleDash.dashboard(new Actor("admin-all"), "platform", null, "all"),
                    jdbcDash.dashboard(new Actor("admin-all"), "platform", null, "all"));
            assertEquals(
                    oracleDash.dashboard(new Actor("admin-all"), "merchant", "m-1", "all"),
                    jdbcDash.dashboard(new Actor("admin-all"), "merchant", "m-1", "all"));

            assertEquals(4, harness.attemptedAcceptedPaymentsSqls.size(),
                    "Expected hinted + fallback accepted-payments SQL attempts for platform and merchant");
            for (String sql : harness.attemptedAcceptedPaymentsSqls) {
                assertTrue(sql.contains("STRAIGHT_JOIN dashboard_order_fact o"),
                        "Both hinted and fallback accepted-payments SQL must use STRAIGHT_JOIN: " + sql);
                assertFalse(sql.contains("INNER JOIN"),
                        "Neither hinted nor fallback accepted-payments SQL may emit INNER JOIN: " + sql);
            }
            assertTrue(harness.attemptedAcceptedPaymentsSqls.stream()
                    .anyMatch(sql -> !sql.contains("WHERE p.merchant_id=?")
                            && sql.contains("FORCE INDEX (ix_dash_pay_state_paid_cov)"
                                    + " STRAIGHT_JOIN dashboard_order_fact o FORCE INDEX (ix_dash_order_paid_join)")));
            assertTrue(harness.attemptedAcceptedPaymentsSqls.stream()
                    .anyMatch(sql -> sql.contains("WHERE p.merchant_id=?")
                            && sql.contains("FORCE INDEX (ix_dash_pay_merch_state_paid_cov)"
                                    + " STRAIGHT_JOIN dashboard_order_fact o FORCE INDEX (ix_dash_order_paid_join)")));

            assertEquals(2, harness.succeededAcceptedPaymentsSqls.size(),
                    "Expected platform and merchant ER 1176 fallback accepted-payments queries to succeed");
            for (String sql : harness.succeededAcceptedPaymentsSqls) {
                assertTrue(sql.contains("FROM dashboard_payment_fact p STRAIGHT_JOIN dashboard_order_fact o ON "),
                        "Fallback accepted-payments SQL must keep STRAIGHT_JOIN without FORCE INDEX: " + sql);
                assertFalse(sql.contains("FORCE INDEX"),
                        "Fallback accepted-payments SQL must omit FORCE INDEX: " + sql);
                assertFalse(sql.contains("INNER JOIN"),
                        "Fallback accepted-payments SQL must not emit INNER JOIN: " + sql);
            }
            assertTrue(harness.succeededAcceptedPaymentsSqls.stream()
                    .anyMatch(sql -> !sql.contains("WHERE p.merchant_id=?")));
            assertTrue(harness.succeededAcceptedPaymentsSqls.stream()
                    .anyMatch(sql -> sql.contains("WHERE p.merchant_id=?")));

            var browseQuery = new CatalogQuery(null, null, null, null, null, null, NOW, null, 50);
            var sceneQuery = new CatalogQuery("WHOLESALE", null, null, null, null, null, NOW, null, 50);
            assertFalse(jdbc.readCatalog(tx -> tx.searchCatalogIds(browseQuery)).isEmpty());
            assertFalse(jdbc.readCatalog(tx -> tx.searchCatalogIds(sceneQuery)).isEmpty());
            assertEquals(
                    Map.of("m-1", 5L, "m-2", 2L),
                    jdbc.readOnly(tx -> tx.countByMerchant(Listing.class, Set.of("m-1", "m-2"), "PUBLISHED")));
            assertTrue(harness.indexFallback1176Count.get() >= 6,
                    "Expected 1176 fallback to exercise across watermark, fact, catalog, and snapshot queries");
        }
    }

    @Test
    void mixedVersionStalePaymentRowWithMatchingWatermarkTriggersReconciliationDriftFallback() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new FullProjectionJdbcHarness();

        Instant windowEnd = NOW.minusSeconds(3600);
        Instant windowStart = windowEnd.minusSeconds(86400);
        String adminId = "fin-admin";
        String merchantId = "m-mixed";

        try (var jdbc = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金标准件", 1, 10000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var delivery = new Delivery(DeliveryMethod.SHIP, "对账买家", "13800000000", "杭州市余杭区", "");
            Instant paidAtA = windowStart.plusSeconds(1200);
            Instant paidAtB = windowStart.plusSeconds(3600);

            var ordA = new TradeOrder("ord-a", 0, "buyer-1", merchantId, "WHOLESALE", List.of(line),
                    10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                    RefundBudget.empty(), paidAtA.minusSeconds(60), paidAtA.plusSeconds(3600),
                    SellerType.MERCHANT.name());
            var payAPending = new PaymentOrder("pay-a", 0, "buyer-1", merchantId, "ord-a",
                    "BANK", "payee-1", 10000L, "PENDING", "", null, 0L);
            var payASucceeded = new PaymentOrder("pay-a", 1, "buyer-1", merchantId, "ord-a",
                    "BANK", "payee-1", 10000L, "SUCCEEDED", "ext-a", paidAtA, 0L);

            var ordB = new TradeOrder("ord-b", 0, "buyer-1", merchantId, "WHOLESALE", List.of(line),
                    10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                    RefundBudget.empty(), paidAtB.minusSeconds(60), paidAtB.plusSeconds(3600),
                    SellerType.MERCHANT.name());
            var payB = new PaymentOrder("pay-b", 0, "buyer-1", merchantId, "ord-b",
                    "BANK", "payee-1", 10000L, "SUCCEEDED", "ext-b", paidAtB, 0L);

            var base = List.<Aggregate>of(
                    new UserAccount(adminId, 0, adminId, "hash", "", Set.of("STAFF"), true),
                    new Merchant(merchantId, 0, adminId, "混版商家", "LIC-MIX", Set.of("hardware"),
                            Map.of(adminId, Set.of("OWNER")), "ACTIVE", "", "payee-1", false, SellerType.MERCHANT),
                    new RoleDefinition("r-fin", 0, "PLATFORM", "", "FIN", "Finance",
                            Set.of("platform.reconciliation.read"), true),
                    new RoleBinding("b-fin", 0, adminId, "PLATFORM", "", "r-fin", true),
                    ordA, ordB, payAPending, payB);
            seedAll(jdbc, base);
            seedAll(oracle, base);
            oracle.transact(tx -> {
                tx.save(payASucceeded, 0L);
                return null;
            });

            // Capture stale PENDING fact before mixed-version snapshot update so paymentFacts stays stale on pay-a
            PaymentFactRow stalePayAFact = harness.paymentFacts.get("pay-a");
            jdbc.transact(tx -> {
                tx.save(payASucceeded, 0L);
                return null;
            });
            harness.paymentFacts.put("pay-a", stalePayAFact);

            // Advance pay-b timestamp later in BOTH snapshot and fact so aggregate watermark (COUNT + MAX updatedAtMs) matches!
            SnapshotRow payASnap = harness.snapshots.get(new SnapshotKey("PaymentOrder", "pay-a"));
            SnapshotRow payBSnap = harness.snapshots.get(new SnapshotKey("PaymentOrder", "pay-b"));
            long laterMs = Math.max(payASnap.updatedAtMs(), payBSnap.updatedAtMs()) + 5000L;
            harness.snapshots.put(
                    new SnapshotKey("PaymentOrder", "pay-b"),
                    new SnapshotRow("PaymentOrder", "pay-b", payBSnap.ownerId(), merchantId, "SUCCEEDED",
                            payBSnap.version(), payBSnap.payload(), payBSnap.schemaVersion(), laterMs));
            PaymentFactRow payBFact = harness.paymentFacts.get("pay-b");
            harness.paymentFacts.put("pay-b", new PaymentFactRow(
                    payBFact.paymentId(), payBFact.orderId(), payBFact.merchantId(), payBFact.paymentState(),
                    payBFact.amountCents(), payBFact.paidAtMs(), payBFact.paidDay(),
                    payBFact.aggregateVersion(), laterMs));

            // Statement contains ONLY ext-b (missing ext-a): accurate reconciliation MUST report MISMATCH_DETECTED!
            var cmd = new ScalarRequests.Reconcile(
                    merchantId,
                    "stmt-mixed-1",
                    List.of(new ScalarRequests.StatementRow(
                            "ext-b", 10000L, 0L, "PAYMENT", "BANK", "payee-1", null, paidAtB)),
                    windowStart, windowEnd, "BANK", "payee-1");

            var jdbcRecon = reconciliationCases(jdbc, codec);
            var oracleRecon = reconciliationCases(oracle, codec);

            Reconciliation expected = oracleRecon.reconcile(new Actor(adminId), "idem-ora-mix", cmd);
            Reconciliation actual = jdbcRecon.reconcile(new Actor(adminId), "idem-jdbc-mix", cmd);

            assertEquals("MISMATCH_DETECTED", expected.status());
            assertEquals(expected.status(), actual.status(),
                    "Per-row drift check must reject stale dashboard_payment_fact and fall back to snapshot scan");
            assertEquals(expected.comparedPayments(), actual.comparedPayments());
            assertEquals(expected.mismatches(), actual.mismatches());
            assertTrue(harness.queryScanCount("PaymentOrder") >= 1,
                    "Drift detection must trigger authoritative PaymentOrder snapshot fallback");
        }
    }

    @Test
    void legacyBlankStateReconciliationSnapshotPreservedInPlatformDashboardCount() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new FullProjectionJdbcHarness();

        try (var jdbc = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            List<Aggregate> fixtures = buildDashboardCatalogAndReconcileFixtures();
            var legacyMismatch = new Reconciliation(
                    "rec-legacy-blank", 0, "admin-all", "m-1", NOW.minusSeconds(1800),
                    "legacy-stmt-1", List.of("legacy mismatch"), 1);
            fixtures.add(legacyMismatch);
            seedInChunks(jdbc, fixtures, 150);
            seedInChunks(oracle, fixtures, 150);
            jdbc.prepareCatalog();

            // Simulate adopted/restored legacy 8-field snapshot whose persisted aggregate_state column is ""
            SnapshotKey legacyKey = new SnapshotKey("Reconciliation", legacyMismatch.id());
            SnapshotRow stored = harness.snapshots.get(legacyKey);
            harness.snapshots.put(legacyKey, new SnapshotRow(
                    stored.type(), stored.id(), stored.ownerId(), stored.merchantId(),
                    "", stored.version(), stored.payload(), stored.schemaVersion(), stored.updatedAtMs()));

            var jdbcDash = dashboardService(jdbc, codec);
            var oracleDash = dashboardService(oracle, codec);
            Map<String, Object> expected = oracleDash.dashboard(new Actor("admin-all"), "platform", null, "7d");
            Map<String, Object> actual = jdbcDash.dashboard(new Actor("admin-all"), "platform", null, "7d");

            assertEquals(1L, expected.get("reconciliationMismatches"));
            assertEquals(expected.get("reconciliationMismatches"), actual.get("reconciliationMismatches"),
                    "Legacy blank-state Reconciliation snapshot must not be dropped by countByState shortcut");
        }
    }

    private static List<Aggregate> buildDashboardCatalogAndReconcileFixtures() {
        var items = new ArrayList<Aggregate>();
        items.add(new UserAccount("admin-all", 0, "admin-all", "hash", "", Set.of("STAFF"), true));
        items.add(new UserAccount("rev-clearance", 0, "rev-clearance", "hash", "", Set.of("STAFF"), true));
        items.add(new UserAccount("rev-wholesale", 0, "rev-wholesale", "hash", "", Set.of("STAFF"), true));

        items.add(new Merchant("m-1", 0, "admin-all", "商家一", "LIC-1", Set.of("hardware"),
                Map.of("admin-all", Set.of("OWNER")), "ACTIVE", "", "payee-1", false, SellerType.MERCHANT));
        items.add(new Merchant("m-2", 0, "admin-all", "商家二", "LIC-2", Set.of("hardware"),
                Map.of("admin-all", Set.of("OWNER")), "ACTIVE", "", "payee-2", false, SellerType.MERCHANT));

        items.add(new RoleDefinition("r-all", 0, "PLATFORM", "", "P_ALL", "Platform All",
                Set.of("platform.order.read", "platform.reconciliation.read", "platform.payment.verify",
                        "platform.merchant.review", "platform.catalog.manage", "platform.aftersales.decide"),
                true));
        items.add(new RoleBinding("b-all", 0, "admin-all", "PLATFORM", "", "r-all", true));

        items.add(new RoleDefinition("r-clr", 0, "PLATFORM", "", "P_CLR", "Clearance Reviewer",
                Set.of("platform.clearance.review"), true));
        items.add(new RoleBinding("b-clr", 0, "rev-clearance", "PLATFORM", "", "r-clr", true));

        items.add(new RoleDefinition("r-whl", 0, "PLATFORM", "", "P_WHL", "Wholesale Reviewer",
                Set.of("platform.wholesale.review"), true));
        items.add(new RoleBinding("b-whl", 0, "rev-wholesale", "PLATFORM", "", "r-whl", true));

        items.add(new RoleDefinition("r-m1", 0, "MERCHANT", "m-1", "M1_FULL", "M1 Role",
                Set.of("merchant.order.read", "merchant.order.ship", "merchant.inventory.read"), true));
        items.add(new RoleBinding("b-m1", 0, "admin-all", "MERCHANT", "m-1", "r-m1", true));

        var disclosure = new Disclosure("NEW_OVERSTOCK", "轻微划痕", 2025, "杭州余杭仓",
                List.of("https://img.example.com/lot.jpg"), "自提或快递", "按披露验收", "v1");

        // m-1 stocks & listings (including shared stock stk-m1-shared <= 5 across 2 wholesale listings!)
        items.add(new InventoryItem("stk-m1-shared", 0, "m-1", 4, 0, 0, true));
        items.add(new InventoryItem("stk-m1-high", 0, "m-1", 25, 0, 0, true));
        items.add(new InventoryItem("stk-m1-clr-ok", 0, "m-1", 5, 0, 0, false));
        items.add(new InventoryItem("stk-m1-clr-exp1", 0, "m-1", 10, 0, 0, false));
        items.add(new InventoryItem("stk-m1-clr-exp2", 0, "m-1", 8, 0, 0, false));

        items.add(new WholesaleOffer("off-m1-1", 0, "m-1", "SPU-1", "SKU-1", "扳手A", "hardware", "件",
                1, 1, List.of(new WholesaleOffer.Tier(1, 5000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                "说明", List.of("https://img.example.com/1.jpg")));
        items.add(new WholesaleOffer("off-m1-2", 0, "m-1", "SPU-1", "SKU-2", "扳手B", "hardware", "件",
                1, 1, List.of(new WholesaleOffer.Tier(1, 6000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                "说明", List.of("https://img.example.com/2.jpg")));
        items.add(new WholesaleOffer("off-m1-3", 0, "m-1", "SPU-2", "SKU-3", "套筒C", "hardware", "件",
                1, 1, List.of(new WholesaleOffer.Tier(1, 7000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                "说明", List.of("https://img.example.com/3.jpg")));

        items.add(new ClearanceLot("lot-m1-ok", 0, "m-1", "未过期清仓", "hardware", "PIECE",
                List.of(new ClearanceLot.AssetLine("A1", "轴承", 5, "件")), 4000L, false, disclosure,
                Set.of(DeliveryMethod.SHIP), 0L, NOW.plusSeconds(86400)));
        items.add(new ClearanceLot("lot-m1-exp-exact", 0, "m-1", "边界过期清仓", "hardware", "PIECE",
                List.of(new ClearanceLot.AssetLine("A2", "轴承", 10, "件")), 4000L, false, disclosure,
                Set.of(DeliveryMethod.SHIP), 0L, NOW));
        items.add(new ClearanceLot("lot-m1-exp-old", 0, "m-1", "已过期清仓", "hardware", "PIECE",
                List.of(new ClearanceLot.AssetLine("A3", "轴承", 8, "件")), 4000L, false, disclosure,
                Set.of(DeliveryMethod.SHIP), 0L, NOW.minusSeconds(3600)));

        items.add(new Listing("lst-m1-w1", 0, "m-1", "WHOLESALE", "off-m1-1", 0L,
                "PUBLISHED", "ok", NOW.minusSeconds(7200), "stk-m1-shared"));
        items.add(new Listing("lst-m1-w2", 0, "m-1", "WHOLESALE", "off-m1-2", 0L,
                "PUBLISHED", "ok", NOW.minusSeconds(7200), "stk-m1-shared"));
        items.add(new Listing("lst-m1-w-pend", 0, "m-1", "WHOLESALE", "off-m1-3", 0L,
                "PENDING_REVIEW", "", null, "stk-m1-high"));
        items.add(new Listing("lst-m1-c-ok", 0, "m-1", "CLEARANCE", "lot-m1-ok", 0L,
                "PUBLISHED", "ok", NOW.minusSeconds(7200), "stk-m1-clr-ok"));
        items.add(new Listing("lst-m1-c-exp1", 0, "m-1", "CLEARANCE", "lot-m1-exp-exact", 0L,
                "PUBLISHED", "ok", NOW.minusSeconds(7200), "stk-m1-clr-exp1"));
        items.add(new Listing("lst-m1-c-exp2", 0, "m-1", "CLEARANCE", "lot-m1-exp-old", 0L,
                "PUBLISHED", "ok", NOW.minusSeconds(7200), "stk-m1-clr-exp2"));
        items.add(new Listing("lst-m1-c-susp", 0, "m-1", "CLEARANCE", "lot-m1-ok", 0L,
                "SUSPENDED", "pause", NOW.minusSeconds(7200), "stk-m1-clr-ok"));

        // m-2 stocks & listings
        items.add(new InventoryItem("stk-m2-w", 0, "m-2", 12, 0, 0, true));
        items.add(new InventoryItem("stk-m2-c", 0, "m-2", 3, 0, 0, false));
        items.add(new WholesaleOffer("off-m2-1", 0, "m-2", "SPU-M2", "SKU-M2", "阀门M2", "hardware", "件",
                1, 1, List.of(new WholesaleOffer.Tier(1, 9000L)), "", Set.of(DeliveryMethod.SHIP), 0L,
                "说明", List.of("https://img.example.com/m2.jpg")));
        items.add(new ClearanceLot("lot-m2-ok", 0, "m-2", "M2清仓", "hardware", "PIECE",
                List.of(new ClearanceLot.AssetLine("B1", "阀门", 3, "件")), 6000L, false, disclosure,
                Set.of(DeliveryMethod.SHIP), 0L, NOW.plusSeconds(172800)));
        items.add(new Listing("lst-m2-w-pub", 0, "m-2", "WHOLESALE", "off-m2-1", 0L,
                "PUBLISHED", "ok", NOW.minusSeconds(7200), "stk-m2-w"));
        items.add(new Listing("lst-m2-w-susp", 0, "m-2", "WHOLESALE", "off-m2-1", 0L,
                "SUSPENDED", "pause", NOW.minusSeconds(7200), "stk-m2-w"));
        items.add(new Listing("lst-m2-c-pub", 0, "m-2", "CLEARANCE", "lot-m2-ok", 0L,
                "PUBLISHED", "ok", NOW.minusSeconds(7200), "stk-m2-c"));
        items.add(new Listing("lst-m2-c-pend", 0, "m-2", "CLEARANCE", "lot-m2-ok", 0L,
                "PENDING_REVIEW", "", null, "stk-m2-c"));

        // 200 historical MATCHED reconciliations (50 for m-1, 150 for m-2)
        for (int i = 0; i < 200; i++) {
            String mid = i < 50 ? "m-1" : "m-2";
            String payee = i < 50 ? "payee-1" : "payee-2";
            Instant pEnd = NOW.minusSeconds(1800L + (long) i * 3600L);
            items.add(new Reconciliation(String.format("rec-ok-%03d", i), 0, "admin-all", mid, pEnd,
                    "stmt-ok-" + i, List.of(), 4, pEnd.minusSeconds(3600), pEnd,
                    "BANK", payee, 4, 0, "MATCHED"));
        }

        // Sample TradeOrder + PaymentOrder + RefundOrder
        var line = new OrderLine("line-1", "lst-m1-w1", "stk-m1-shared", 0L, "扳手A", 1, 5000L, "TIER", "{}", "",
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var delivery = new Delivery(DeliveryMethod.SHIP, "买家甲", "13800000000", "杭州市余杭区", "");
        Instant ordTime = NOW.minusSeconds(7200);
        items.add(new TradeOrder("ord-1", 0, "buyer-1", "m-1", "WHOLESALE", List.of(line),
                5000L, 0L, 5000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                RefundBudget.empty(), ordTime, ordTime.plusSeconds(3600), SellerType.MERCHANT.name()));
        items.add(new PaymentOrder("pay-1", 0, "buyer-1", "m-1", "ord-1",
                "BANK", "payee-1", 5000L, "SUCCEEDED", "ext-1", ordTime.plusSeconds(60), 0L));
        items.add(new RefundOrder("ref-1", 0, "buyer-1", "m-1", "ord-1", "pay-1", "as-1",
                1000L, "SUCCEEDED", "rext-1", ordTime.plusSeconds(600), "op-1", "fin-1",
                ordTime.plusSeconds(300), ordTime.plusSeconds(600), "BANK", "SUCCESS"));
        return items;
    }

    private static void seedAll(UnitOfWork uow, List<Aggregate> aggregates) {
        uow.transact(tx -> {
            for (var item : aggregates) {
                tx.save(item, -1);
            }
            return null;
        });
    }

    private static void seedInChunks(UnitOfWork uow, List<Aggregate> aggregates, int chunkSize) {
        for (int start = 0; start < aggregates.size(); start += chunkSize) {
            List<Aggregate> sub = aggregates.subList(start, Math.min(start + chunkSize, aggregates.size()));
            seedAll(uow, sub);
        }
    }

    private static DashboardQueryService dashboardService(UnitOfWork uow, RecordJsonCodec codec) {
        var support = new CaseSupport(
                uow, codec, new SecurityAdapter(SECRET), Clock.fixed(NOW, ZoneOffset.UTC), Settings.local());
        return new DashboardQueryService(support);
    }

    private static ReconciliationCases reconciliationCases(UnitOfWork uow, RecordJsonCodec codec) {
        var support = new CaseSupport(
                uow, codec, new SecurityAdapter(SECRET), Clock.fixed(NOW, ZoneOffset.UTC), Settings.local());
        return new ReconciliationCases(support);
    }

    private record SnapshotKey(String type, String id) implements Comparable<SnapshotKey> {
        @Override
        public int compareTo(SnapshotKey other) {
            int cmp = type.compareTo(other.type);
            return cmp != 0 ? cmp : id.compareTo(other.id);
        }
    }

    private record SnapshotRow(
            String type,
            String id,
            String ownerId,
            String merchantId,
            String state,
            long version,
            String payload,
            int schemaVersion,
            long updatedAtMs) {}

    private record CatalogRow(
            String listingId,
            String scene,
            String merchantId,
            String category,
            String spuId,
            String skuCode,
            String saleMode,
            long priceCents,
            int availableQty,
            String listingState,
            String merchantState,
            Long expiresAtMs,
            String title,
            String stockId,
            String targetId) {}

    private record OrderFactRow(
            String orderId,
            String merchantId,
            String orderState,
            String paymentState,
            long createdAtMs,
            int pendingShipment,
            long aggregateVersion,
            long snapshotUpdatedAtMs) {}

    private record PaymentFactRow(
            String paymentId,
            String orderId,
            String merchantId,
            String paymentState,
            long amountCents,
            Long paidAtMs,
            String paidDay,
            long aggregateVersion,
            long snapshotUpdatedAtMs) {}

    private record RefundFactRow(
            String refundId,
            String orderId,
            String merchantId,
            String refundState,
            long amountCents,
            Long effectiveAtMs,
            long aggregateVersion,
            long snapshotUpdatedAtMs) {}

    private static final class FullProjectionJdbcHarness {
        final NavigableMap<SnapshotKey, SnapshotRow> snapshots = new TreeMap<>();
        final NavigableMap<String, CatalogRow> catalogRows = new TreeMap<>();
        final NavigableMap<String, OrderFactRow> orderFacts = new TreeMap<>();
        final NavigableMap<String, PaymentFactRow> paymentFacts = new TreeMap<>();
        final NavigableMap<String, RefundFactRow> refundFacts = new TreeMap<>();
        final Map<String, String> uniqueClaims = new HashMap<>();

        boolean catalogReadyRow = true;
        boolean dashboardReadyRow = true;
        boolean rejectIndexHintsWith1176 = false;

        final Map<String, AtomicInteger> queryScansByType = new ConcurrentHashMap<>();
        final Map<String, AtomicInteger> queryScansByTypeAndState = new ConcurrentHashMap<>();
        final Map<String, AtomicInteger> findAllRowsByType = new ConcurrentHashMap<>();
        final AtomicInteger reconciliationRowsScanned = new AtomicInteger();
        final AtomicInteger indexFallback1176Count = new AtomicInteger();
        final List<String> attemptedAcceptedPaymentsSqls = Collections.synchronizedList(new ArrayList<>());
        final List<String> succeededAcceptedPaymentsSqls = Collections.synchronizedList(new ArrayList<>());

        void resetCounters() {
            queryScansByType.clear();
            queryScansByTypeAndState.clear();
            findAllRowsByType.clear();
            reconciliationRowsScanned.set(0);
            indexFallback1176Count.set(0);
            attemptedAcceptedPaymentsSqls.clear();
            succeededAcceptedPaymentsSqls.clear();
        }

        int queryScanCount(String type) {
            var counter = queryScansByType.get(type);
            return counter == null ? 0 : counter.get();
        }

        int queryScanByStateCount(String type, String state) {
            var counter = queryScansByTypeAndState.get(type + ":" + state);
            return counter == null ? 0 : counter.get();
        }

        int findAllRowsFetched(String type) {
            var counter = findAllRowsByType.get(type);
            return counter == null ? 0 : counter.get();
        }

        int reconciliationRowsScanned() {
            return reconciliationRowsScanned.get();
        }

        Connection openConnection() {
            final int[] isolation = {Connection.TRANSACTION_READ_COMMITTED};
            final boolean[] autoCommit = {true};
            final boolean[] readOnly = {false};
            return (Connection) Proxy.newProxyInstance(
                    Connection.class.getClassLoader(),
                    new Class<?>[]{Connection.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "getTransactionIsolation" -> isolation[0];
                        case "setTransactionIsolation" -> {
                            isolation[0] = (Integer) args[0];
                            yield null;
                        }
                        case "getAutoCommit" -> autoCommit[0];
                        case "setAutoCommit" -> {
                            autoCommit[0] = (Boolean) args[0];
                            yield null;
                        }
                        case "isReadOnly" -> readOnly[0];
                        case "setReadOnly" -> {
                            readOnly[0] = (Boolean) args[0];
                            yield null;
                        }
                        case "commit", "rollback", "close" -> null;
                        case "isValid" -> true;
                        case "createStatement" -> createStatement();
                        case "prepareStatement" -> prepareStatement((String) args[0]);
                        default -> throw new UnsupportedOperationException("Connection." + method.getName());
                    });
        }

        private void checkIndexHintSimulation(String sql) throws SQLException {
            if (rejectIndexHintsWith1176 && (sql.contains("FORCE INDEX") || sql.contains("USE INDEX"))) {
                indexFallback1176Count.incrementAndGet();
                throw new SQLException("Key doesn't exist in table", "42000", 1176);
            }
        }

        private Statement createStatement() {
            return (Statement) Proxy.newProxyInstance(
                    Statement.class.getClassLoader(),
                    new Class<?>[]{Statement.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "close" -> null;
                        case "executeQuery" -> executeStatementQuery((String) args[0]);
                        case "executeUpdate" -> executeStatementUpdate((String) args[0]);
                        default -> throw new UnsupportedOperationException("Statement." + method.getName());
                    });
        }

        private ResultSet executeStatementQuery(String sql) throws SQLException {
            checkIndexHintSimulation(sql);
            if (sql.startsWith("SELECT ready FROM catalog_rebuild_state")) {
                return resultSet(List.<Object[]>of(new Object[]{catalogReadyRow}));
            }
            if (sql.startsWith("SELECT EXISTS(SELECT 1 FROM catalog_projection")) {
                boolean legacyBlank = catalogRows.values().stream()
                        .anyMatch(r -> r.stockId().isEmpty() || r.targetId().isEmpty());
                return resultSet(List.<Object[]>of(new Object[]{legacyBlank}));
            }
            if (sql.startsWith("SELECT ready FROM dashboard_rebuild_state")) {
                return resultSet(List.<Object[]>of(new Object[]{dashboardReadyRow}));
            }
            if (sql.startsWith("SELECT (SELECT ready FROM dashboard_rebuild_state WHERE generation=1),")) {
                long[] ordSnap = snapshotStats("TradeOrder");
                long[] ordFact = orderFactStats();
                long[] paySnap = snapshotStats("PaymentOrder");
                long[] payFact = paymentFactStats();
                long[] refSnap = snapshotStats("RefundOrder");
                long[] refFact = refundFactStats();
                return resultSet(List.<Object[]>of(new Object[]{
                        dashboardReadyRow,
                        ordSnap[0], ordSnap[1], ordFact[0], ordFact[1], ordFact[2],
                        paySnap[0], paySnap[1], payFact[0], payFact[1], payFact[2],
                        refSnap[0], refSnap[1], refFact[0], refFact[1], refFact[2]
                }));
            }
            if (sql.startsWith("SELECT EXISTS(SELECT 1 FROM aggregate_snapshot s")) {
                return resultSet(List.<Object[]>of(new Object[]{Boolean.FALSE}));
            }
            throw new UnsupportedOperationException("Unhandled Statement.executeQuery: " + sql);
        }

        private int executeStatementUpdate(String sql) {
            if (sql.startsWith("UPDATE dashboard_rebuild_state SET ready=TRUE")) {
                dashboardReadyRow = true;
                return 1;
            }
            if (sql.startsWith("INSERT INTO dashboard_rebuild_state")) {
                return 1;
            }
            throw new UnsupportedOperationException("Unhandled Statement.executeUpdate: " + sql);
        }

        private PreparedStatement prepareStatement(String sql) {
            final Map<Integer, Object> params = new HashMap<>();
            final List<Map<Integer, Object>> batches = new ArrayList<>();
            return (PreparedStatement) Proxy.newProxyInstance(
                    PreparedStatement.class.getClassLoader(),
                    new Class<?>[]{PreparedStatement.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "close" -> null;
                        case "setString", "setLong", "setInt", "setObject" -> {
                            params.put((Integer) args[0], args[1]);
                            yield null;
                        }
                        case "setNull" -> {
                            params.put((Integer) args[0], null);
                            yield null;
                        }
                        case "addBatch" -> {
                            batches.add(new HashMap<>(params));
                            params.clear();
                            yield null;
                        }
                        case "executeBatch" -> {
                            int[] counts = new int[batches.size()];
                            for (int i = 0; i < batches.size(); i++) {
                                counts[i] = executePreparedUpdate(sql, batches.get(i));
                            }
                            batches.clear();
                            yield counts;
                        }
                        case "executeUpdate" -> executePreparedUpdate(sql, params);
                        case "executeQuery" -> executePreparedQuery(sql, params);
                        default -> throw new UnsupportedOperationException("PreparedStatement." + method.getName());
                    });
        }

        private int executePreparedUpdate(String sql, Map<Integer, Object> params) throws SQLException {
            if (sql.startsWith("INSERT INTO unique_claim")) {
                String claimKey = params.get(1) + ":" + params.get(2);
                if (uniqueClaims.containsKey(claimKey)) {
                    throw new SQLException("Duplicate claim", "23000", 1062);
                }
                uniqueClaims.put(claimKey, (String) params.get(3));
                return 1;
            }
            if (sql.startsWith("DELETE FROM unique_claim")) {
                uniqueClaims.remove(params.get(1) + ":" + params.get(2));
                return 1;
            }
            if (sql.startsWith("INSERT INTO aggregate_snapshot(")) {
                String ownerId = (String) params.get(1);
                String merchantId = (String) params.get(2);
                String state = (String) params.get(3);
                long version = ((Number) params.get(4)).longValue();
                String payload = (String) params.get(5);
                int schemaVer = ((Number) params.get(6)).intValue();
                long updatedAtMs = ((Number) params.get(7)).longValue();
                String type = (String) params.get(8);
                String id = (String) params.get(9);
                SnapshotKey key = new SnapshotKey(type, id);
                if (snapshots.containsKey(key)) {
                    throw new SQLException("Duplicate snapshot", "23000", 1062);
                }
                snapshots.put(key, new SnapshotRow(
                        type, id, ownerId, merchantId, state, version, payload, schemaVer, updatedAtMs));
                return 1;
            }
            if (sql.startsWith("UPDATE aggregate_snapshot SET owner_id=?")) {
                String ownerId = (String) params.get(1);
                String merchantId = (String) params.get(2);
                String state = (String) params.get(3);
                long version = ((Number) params.get(4)).longValue();
                String payload = (String) params.get(5);
                int schemaVer = ((Number) params.get(6)).intValue();
                long updatedAtMs = ((Number) params.get(7)).longValue();
                String type = (String) params.get(8);
                String id = (String) params.get(9);
                long expected = ((Number) params.get(10)).longValue();
                SnapshotKey key = new SnapshotKey(type, id);
                SnapshotRow existing = snapshots.get(key);
                if (existing == null || existing.version() != expected) {
                    return 0;
                }
                snapshots.put(key, new SnapshotRow(
                        type, id, ownerId, merchantId, state, version, payload, schemaVer, updatedAtMs));
                return 1;
            }
            if (sql.startsWith("INSERT INTO catalog_projection(")) {
                String listingId = (String) params.get(1);
                CatalogRow row = new CatalogRow(
                        listingId,
                        (String) params.get(2),
                        (String) params.get(3),
                        (String) params.get(4),
                        (String) params.get(5),
                        (String) params.get(6),
                        (String) params.get(7),
                        ((Number) params.get(8)).longValue(),
                        ((Number) params.get(9)).intValue(),
                        (String) params.get(10),
                        (String) params.get(11),
                        params.get(12) == null ? null : ((Number) params.get(12)).longValue(),
                        (String) params.get(13),
                        (String) params.get(14),
                        (String) params.get(15));
                catalogRows.put(listingId, row);
                return 1;
            }
            if (sql.startsWith("UPDATE catalog_projection SET merchant_state=? WHERE listing_id=?")) {
                String state = (String) params.get(1);
                String listingId = (String) params.get(2);
                CatalogRow prev = catalogRows.get(listingId);
                if (prev != null) {
                    catalogRows.put(listingId, new CatalogRow(
                            prev.listingId(), prev.scene(), prev.merchantId(), prev.category(), prev.spuId(),
                            prev.skuCode(), prev.saleMode(), prev.priceCents(), prev.availableQty(),
                            prev.listingState(), state, prev.expiresAtMs(), prev.title(), prev.stockId(),
                            prev.targetId()));
                }
                return 1;
            }
            if (sql.startsWith("UPDATE catalog_projection SET available_qty=? WHERE stock_id=? AND merchant_id=?")) {
                int qty = ((Number) params.get(1)).intValue();
                String stockId = (String) params.get(2);
                String merchantId = (String) params.get(3);
                for (var entry : catalogRows.entrySet()) {
                    CatalogRow prev = entry.getValue();
                    if (prev.stockId().equals(stockId) && prev.merchantId().equals(merchantId)) {
                        entry.setValue(new CatalogRow(
                                prev.listingId(), prev.scene(), prev.merchantId(), prev.category(), prev.spuId(),
                                prev.skuCode(), prev.saleMode(), prev.priceCents(), qty, prev.listingState(),
                                prev.merchantState(), prev.expiresAtMs(), prev.title(), prev.stockId(),
                                prev.targetId()));
                    }
                }
                return 1;
            }
            if (sql.startsWith("UPDATE catalog_projection SET category=?")) {
                return 1;
            }
            if (sql.startsWith("INSERT INTO dashboard_order_fact")) {
                String orderId = (String) params.get(1);
                orderFacts.put(orderId, new OrderFactRow(
                        orderId, (String) params.get(2), (String) params.get(3), (String) params.get(4),
                        ((Number) params.get(5)).longValue(), ((Number) params.get(6)).intValue(),
                        ((Number) params.get(7)).longValue(), ((Number) params.get(8)).longValue()));
                return 1;
            }
            if (sql.startsWith("INSERT INTO dashboard_payment_fact")) {
                String paymentId = (String) params.get(1);
                paymentFacts.put(paymentId, new PaymentFactRow(
                        paymentId, (String) params.get(2), (String) params.get(3), (String) params.get(4),
                        ((Number) params.get(5)).longValue(),
                        params.get(6) == null ? null : ((Number) params.get(6)).longValue(),
                        (String) params.get(7),
                        ((Number) params.get(8)).longValue(), ((Number) params.get(9)).longValue()));
                return 1;
            }
            if (sql.startsWith("INSERT INTO dashboard_refund_fact")) {
                String refundId = (String) params.get(1);
                refundFacts.put(refundId, new RefundFactRow(
                        refundId, (String) params.get(2), (String) params.get(3), (String) params.get(4),
                        ((Number) params.get(5)).longValue(),
                        params.get(6) == null ? null : ((Number) params.get(6)).longValue(),
                        ((Number) params.get(7)).longValue(), ((Number) params.get(8)).longValue()));
                return 1;
            }
            throw new UnsupportedOperationException("Unhandled PreparedStatement.executeUpdate: " + sql);
        }

        private ResultSet executePreparedQuery(String sql, Map<Integer, Object> params) throws SQLException {
            if (sql.startsWith("SELECT p.paid_day,COUNT(*),COALESCE(SUM(p.amount_cents),0)")) {
                attemptedAcceptedPaymentsSqls.add(sql);
            }
            checkIndexHintSimulation(sql);
            if (sql.startsWith("SELECT listing_id FROM catalog_projection WHERE merchant_id=? ORDER BY listing_id")) {
                String merchant = (String) params.get(1);
                var out = new ArrayList<Object[]>();
                for (CatalogRow r : catalogRows.values()) {
                    if (r.merchantId().equals(merchant)) {
                        out.add(new Object[]{r.listingId()});
                    }
                }
                return resultSet(out);
            }
            if (sql.startsWith("SELECT listing_id FROM catalog_projection") && sql.endsWith("LIMIT 1")) {
                String merchant = sql.contains("WHERE merchant_id=?") ? (String) params.get(1) : null;
                for (CatalogRow r : catalogRows.values()) {
                    if (merchant == null || r.merchantId().equals(merchant)) {
                        return resultSet(List.<Object[]>of(new Object[]{r.listingId()}));
                    }
                }
                return resultSet(List.of());
            }
            if (sql.startsWith("SELECT listing_id FROM catalog_projection")) {
                long activeAt = ((Number) params.get(1)).longValue();
                String scene = sql.contains("AND scene=?") ? (String) params.get(2) : null;
                var out = new ArrayList<Object[]>();
                for (CatalogRow r : catalogRows.values()) {
                    if ("PUBLISHED".equals(r.listingState())
                            && "ACTIVE".equals(r.merchantState())
                            && (r.expiresAtMs() == null || r.expiresAtMs() > activeAt)
                            && (scene == null || r.scene().equals(scene))) {
                        out.add(new Object[]{r.listingId()});
                    }
                }
                return resultSet(out);
            }
            if (sql.startsWith("SELECT scene,listing_state,COUNT(*),")) {
                long activeAt = ((Number) params.get(1)).longValue();
                String merchant = sql.contains("WHERE merchant_id=?") ? (String) params.get(2) : null;
                record Key(String scene, String state) {}
                var grouped = new HashMap<Key, long[]>();
                for (CatalogRow r : catalogRows.values()) {
                    if (merchant != null && !r.merchantId().equals(merchant)) {
                        continue;
                    }
                    long[] agg = grouped.computeIfAbsent(new Key(r.scene(), r.listingState()), k -> new long[2]);
                    agg[0]++;
                    if (r.expiresAtMs() == null || r.expiresAtMs() > activeAt) {
                        agg[1]++;
                    }
                }
                var out = new ArrayList<Object[]>();
                grouped.forEach((k, agg) -> out.add(new Object[]{k.scene(), k.state(), agg[0], agg[1]}));
                return resultSet(out);
            }
            if (sql.startsWith("SELECT COUNT(DISTINCT CASE WHEN stock_id<>'' THEN stock_id END),")) {
                String merchant = (String) params.get(1);
                var allStocks = new java.util.HashSet<String>();
                var lowStocks = new java.util.HashSet<String>();
                for (CatalogRow r : catalogRows.values()) {
                    if (r.merchantId().equals(merchant) && !r.stockId().isEmpty()) {
                        allStocks.add(r.stockId());
                        if (r.availableQty() <= 5) {
                            lowStocks.add(r.stockId());
                        }
                    }
                }
                return resultSet(List.<Object[]>of(new Object[]{(long) allStocks.size(), (long) lowStocks.size()}));
            }
            if (sql.startsWith("SELECT COUNT(*) FROM aggregate_snapshot")
                    && sql.contains("WHERE aggregate_type=? AND merchant_id=?")) {
                String type = (String) params.get(1);
                String merchant = (String) params.get(2);
                long cnt = snapshots.values().stream()
                        .filter(r -> r.type().equals(type) && r.merchantId().equals(merchant))
                        .count();
                return resultSet(List.<Object[]>of(new Object[]{cnt}));
            }
            if (sql.startsWith("SELECT merchant_id,COUNT(*) FROM aggregate_snapshot")) {
                String type = (String) params.get(1);
                String state = (String) params.get(2);
                var targetMerchants = new java.util.HashSet<String>();
                for (int i = 3; i <= params.size(); i++) {
                    targetMerchants.add((String) params.get(i));
                }
                var counts = new TreeMap<String, Long>();
                for (SnapshotRow r : snapshots.values()) {
                    if (r.type().equals(type) && r.state().equals(state) && targetMerchants.contains(r.merchantId())) {
                        counts.merge(r.merchantId(), 1L, Long::sum);
                    }
                }
                var out = new ArrayList<Object[]>();
                counts.forEach((m, cnt) -> out.add(new Object[]{m, cnt}));
                return resultSet(out);
            }
            if (sql.startsWith("SELECT payload,payload_schema_version FROM aggregate_snapshot")) {
                String type = (String) params.get(1);
                String id = (String) params.get(2);
                SnapshotRow row = snapshots.get(new SnapshotKey(type, id));
                return row == null
                        ? resultSet(List.of())
                        : resultSet(List.<Object[]>of(new Object[]{row.payload(), row.schemaVersion()}));
            }
            if (sql.startsWith("SELECT aggregate_state,COUNT(*) FROM aggregate_snapshot")) {
                String type = (String) params.get(1);
                String merchant = sql.contains("merchant_id=?") ? (String) params.get(2) : null;
                Map<String, Long> counts = new TreeMap<>();
                for (SnapshotRow row : snapshots.values()) {
                    if (row.type().equals(type) && (merchant == null || row.merchantId().equals(merchant))) {
                        counts.merge(row.state(), 1L, Long::sum);
                    }
                }
                var out = new ArrayList<Object[]>();
                counts.forEach((state, cnt) -> out.add(new Object[]{state, cnt}));
                return resultSet(out);
            }
            if (sql.startsWith("SELECT aggregate_id, payload, payload_schema_version FROM aggregate_snapshot")) {
                return queryAggregateSnapshots(sql, params);
            }
            if (sql.startsWith("SELECT payment_id FROM dashboard_payment_fact")) {
                String merchant = (String) params.get(1);
                long start = ((Number) params.get(2)).longValue();
                long end = ((Number) params.get(3)).longValue();
                var out = new ArrayList<Object[]>();
                for (PaymentFactRow p : paymentFacts.values()) {
                    if (p.merchantId().equals(merchant)
                            && "SUCCEEDED".equals(p.paymentState())
                            && p.paidAtMs() != null && p.paidAtMs() >= start && p.paidAtMs() <= end) {
                        out.add(new Object[]{p.paymentId()});
                    }
                }
                return resultSet(out);
            }
            if (sql.startsWith("SELECT refund_id FROM dashboard_refund_fact")
                    && sql.contains("effective_at_ms BETWEEN ? AND ?")) {
                String merchant = (String) params.get(1);
                long start = ((Number) params.get(2)).longValue();
                long end = ((Number) params.get(3)).longValue();
                var out = new ArrayList<Object[]>();
                for (RefundFactRow r : refundFacts.values()) {
                    if (r.merchantId().equals(merchant)
                            && "SUCCEEDED".equals(r.refundState())
                            && r.effectiveAtMs() != null && r.effectiveAtMs() >= start && r.effectiveAtMs() <= end) {
                        out.add(new Object[]{r.refundId()});
                    }
                }
                return resultSet(out);
            }
            if (sql.startsWith("SELECT refund_id FROM dashboard_refund_fact")
                    && sql.contains("AND order_id IN (")) {
                String merchant = (String) params.get(1);
                long end = ((Number) params.get(2)).longValue();
                var targetOrders = new java.util.HashSet<String>();
                for (int i = 3; i <= params.size(); i++) {
                    targetOrders.add((String) params.get(i));
                }
                var out = new ArrayList<Object[]>();
                for (RefundFactRow r : refundFacts.values()) {
                    if (r.merchantId().equals(merchant)
                            && "SUCCEEDED".equals(r.refundState())
                            && r.effectiveAtMs() != null && r.effectiveAtMs() <= end
                            && targetOrders.contains(r.orderId())) {
                        out.add(new Object[]{r.refundId()});
                    }
                }
                return resultSet(out);
            }
            if (sql.startsWith("SELECT COUNT(*) FROM dashboard_order_fact WHERE") && sql.contains("created_at_ms")) {
                boolean byMerchant = sql.contains("merchant_id=?");
                String merchant = byMerchant ? (String) params.get(1) : null;
                long start = ((Number) params.get(byMerchant ? 2 : 1)).longValue();
                long end = ((Number) params.get(byMerchant ? 3 : 2)).longValue();
                long cnt = orderFacts.values().stream()
                        .filter(r -> (merchant == null || r.merchantId().equals(merchant))
                                && r.createdAtMs() >= start && r.createdAtMs() <= end)
                        .count();
                return resultSet(List.<Object[]>of(new Object[]{cnt}));
            }
            if (sql.startsWith("SELECT order_state,COUNT(*) FROM dashboard_order_fact")) {
                String merchant = sql.contains("merchant_id=?") ? (String) params.get(1) : null;
                Map<String, Long> states = new TreeMap<>();
                for (OrderFactRow r : orderFacts.values()) {
                    if (merchant == null || r.merchantId().equals(merchant)) {
                        states.merge(r.orderState(), 1L, Long::sum);
                    }
                }
                var out = new ArrayList<Object[]>();
                states.forEach((k, v) -> out.add(new Object[]{k, v}));
                return resultSet(out);
            }
            if (sql.startsWith("SELECT COUNT(*) FROM dashboard_order_fact WHERE")
                    && sql.contains("pending_shipment=1")) {
                String merchant = sql.contains("merchant_id=?") ? (String) params.get(1) : null;
                long cnt = orderFacts.values().stream()
                        .filter(r -> (merchant == null || r.merchantId().equals(merchant))
                                && "ACTIVE".equals(r.orderState()) && r.pendingShipment() == 1)
                        .count();
                return resultSet(List.<Object[]>of(new Object[]{cnt}));
            }
            if (sql.startsWith("SELECT COALESCE(SUM(amount_cents),0) FROM dashboard_payment_fact")) {
                boolean byMerchant = sql.contains("merchant_id=?");
                String merchant = byMerchant ? (String) params.get(1) : null;
                long start = ((Number) params.get(byMerchant ? 2 : 1)).longValue();
                long end = ((Number) params.get(byMerchant ? 3 : 2)).longValue();
                long sum = paymentFacts.values().stream()
                        .filter(r -> (merchant == null || r.merchantId().equals(merchant))
                                && "SUCCEEDED".equals(r.paymentState())
                                && r.paidAtMs() != null && r.paidAtMs() >= start && r.paidAtMs() <= end)
                        .mapToLong(PaymentFactRow::amountCents)
                        .sum();
                return resultSet(List.<Object[]>of(new Object[]{BigDecimal.valueOf(sum)}));
            }
            if (sql.startsWith("SELECT p.paid_day,COUNT(*),COALESCE(SUM(p.amount_cents),0)")) {
                succeededAcceptedPaymentsSqls.add(sql);
                boolean byMerchant = sql.contains("WHERE p.merchant_id=?");
                String merchant = byMerchant ? (String) params.get(1) : null;
                long start = ((Number) params.get(byMerchant ? 2 : 1)).longValue();
                long end = ((Number) params.get(byMerchant ? 3 : 2)).longValue();
                Map<String, long[]> byDay = new TreeMap<>();
                for (PaymentFactRow p : paymentFacts.values()) {
                    if (merchant != null && !p.merchantId().equals(merchant)) {
                        continue;
                    }
                    if (!"SUCCEEDED".equals(p.paymentState())
                            || p.paidAtMs() == null || p.paidAtMs() < start || p.paidAtMs() > end) {
                        continue;
                    }
                    OrderFactRow o = orderFacts.get(p.orderId());
                    if (o != null && o.merchantId().equals(p.merchantId()) && "PAID".equals(o.paymentState())) {
                        long[] bucket = byDay.computeIfAbsent(p.paidDay(), ignored -> new long[2]);
                        bucket[0]++;
                        bucket[1] = Math.addExact(bucket[1], p.amountCents());
                    }
                }
                var out = new ArrayList<Object[]>();
                byDay.forEach((day, bucket) -> out.add(new Object[]{day, bucket[0], BigDecimal.valueOf(bucket[1])}));
                return resultSet(out);
            }
            if (sql.startsWith("SELECT COALESCE(SUM(r.amount_cents),0),")) {
                boolean byMerchant = sql.contains("WHERE r.merchant_id=?");
                String merchant = byMerchant ? (String) params.get(1) : null;
                long start = ((Number) params.get(byMerchant ? 2 : 1)).longValue();
                long end = ((Number) params.get(byMerchant ? 3 : 2)).longValue();
                long total = 0L;
                long accepted = 0L;
                for (RefundFactRow r : refundFacts.values()) {
                    if (merchant != null && !r.merchantId().equals(merchant)) {
                        continue;
                    }
                    if (!"SUCCEEDED".equals(r.refundState())
                            || r.effectiveAtMs() == null || r.effectiveAtMs() < start || r.effectiveAtMs() > end) {
                        continue;
                    }
                    total = Math.addExact(total, r.amountCents());
                    OrderFactRow o = orderFacts.get(r.orderId());
                    if (o != null && o.merchantId().equals(r.merchantId()) && "PAID".equals(o.paymentState())) {
                        accepted = Math.addExact(accepted, r.amountCents());
                    }
                }
                return resultSet(List.<Object[]>of(new Object[]{
                        BigDecimal.valueOf(total), BigDecimal.valueOf(accepted)
                }));
            }
            if (sql.startsWith("SELECT EXISTS(SELECT 1 FROM aggregate_snapshot s")
                    && sql.contains("s.aggregate_type='PaymentOrder' AND s.merchant_id=?")) {
                String merchant = (String) params.get(1);
                boolean drifted = hasMerchantPaymentDrift(merchant);
                return resultSet(List.<Object[]>of(new Object[]{drifted}));
            }
            if (sql.startsWith("SELECT EXISTS(SELECT 1 FROM aggregate_snapshot s")
                    && sql.contains("s.aggregate_type='RefundOrder' AND s.merchant_id=?")) {
                String merchant = (String) params.get(1);
                boolean drifted = hasMerchantRefundDrift(merchant);
                return resultSet(List.<Object[]>of(new Object[]{drifted}));
            }
            throw new UnsupportedOperationException("Unhandled PreparedStatement.executeQuery: " + sql);
        }

        private boolean hasMerchantPaymentDrift(String merchant) {
            for (SnapshotRow s : snapshots.values()) {
                if ("PaymentOrder".equals(s.type()) && merchant.equals(s.merchantId())) {
                    PaymentFactRow f = paymentFacts.get(s.id());
                    if (f == null || f.aggregateVersion() != s.version()
                            || f.snapshotUpdatedAtMs() != s.updatedAtMs()) {
                        return true;
                    }
                }
            }
            for (PaymentFactRow f : paymentFacts.values()) {
                if (merchant.equals(f.merchantId())
                        && !snapshots.containsKey(new SnapshotKey("PaymentOrder", f.paymentId()))) {
                    return true;
                }
            }
            return false;
        }

        private boolean hasMerchantRefundDrift(String merchant) {
            for (SnapshotRow s : snapshots.values()) {
                if ("RefundOrder".equals(s.type()) && merchant.equals(s.merchantId())) {
                    RefundFactRow f = refundFacts.get(s.id());
                    if (f == null || f.aggregateVersion() != s.version()
                            || f.snapshotUpdatedAtMs() != s.updatedAtMs()) {
                        return true;
                    }
                }
            }
            for (RefundFactRow f : refundFacts.values()) {
                if (merchant.equals(f.merchantId())
                        && !snapshots.containsKey(new SnapshotKey("RefundOrder", f.refundId()))) {
                    return true;
                }
            }
            return false;
        }

        private ResultSet queryAggregateSnapshots(String sql, Map<Integer, Object> params) {
            String type = (String) params.get(1);
            if (sql.contains("AND aggregate_id IN (")) {
                var out = new ArrayList<Object[]>();
                for (int i = 2; i <= params.size(); i++) {
                    String id = (String) params.get(i);
                    SnapshotRow row = snapshots.get(new SnapshotKey(type, id));
                    if (row != null) {
                        out.add(new Object[]{row.id(), row.payload(), row.schemaVersion()});
                    }
                }
                findAllRowsByType.computeIfAbsent(type, k -> new AtomicInteger()).addAndGet(out.size());
                return resultSet(out);
            }
            int idx = 2;
            String owner = sql.contains("AND owner_id=?") ? (String) params.get(idx++) : null;
            String merchant = sql.contains("AND merchant_id=?") ? (String) params.get(idx++) : null;
            String state = sql.contains("AND aggregate_state=?") ? (String) params.get(idx++) : null;
            String afterId = sql.contains("AND aggregate_id>?") ? (String) params.get(idx++) : null;
            int limit = ((Number) params.get(idx)).intValue();

            queryScansByType.computeIfAbsent(type, k -> new AtomicInteger()).incrementAndGet();
            queryScansByTypeAndState
                    .computeIfAbsent(type + ":" + state, k -> new AtomicInteger())
                    .incrementAndGet();

            var out = new ArrayList<Object[]>();
            for (SnapshotRow row : snapshots.values()) {
                if (!row.type().equals(type)) {
                    continue;
                }
                if (owner != null && !row.ownerId().equals(owner)) {
                    continue;
                }
                if (merchant != null && !row.merchantId().equals(merchant)) {
                    continue;
                }
                if (state != null && !row.state().equals(state)) {
                    continue;
                }
                if (afterId != null && row.id().compareTo(afterId) <= 0) {
                    continue;
                }
                out.add(new Object[]{row.id(), row.payload(), row.schemaVersion()});
                if (out.size() >= limit) {
                    break;
                }
            }
            if ("Reconciliation".equals(type)) {
                reconciliationRowsScanned.addAndGet(out.size());
            }
            return resultSet(out);
        }

        private long[] snapshotStats(String type) {
            long cnt = 0L;
            long maxTs = -1L;
            for (SnapshotRow r : snapshots.values()) {
                if (r.type().equals(type)) {
                    cnt++;
                    maxTs = Math.max(maxTs, r.updatedAtMs());
                }
            }
            return new long[]{cnt, maxTs};
        }

        private long[] orderFactStats() {
            long cnt = orderFacts.size();
            long maxTs = orderFacts.values().stream().mapToLong(OrderFactRow::snapshotUpdatedAtMs).max().orElse(-1L);
            long minVer = orderFacts.values().stream().mapToLong(OrderFactRow::aggregateVersion).min().orElse(0L);
            return new long[]{cnt, maxTs, minVer};
        }

        private long[] paymentFactStats() {
            long cnt = paymentFacts.size();
            long maxTs = paymentFacts.values().stream()
                    .mapToLong(PaymentFactRow::snapshotUpdatedAtMs).max().orElse(-1L);
            long minVer = paymentFacts.values().stream().mapToLong(PaymentFactRow::aggregateVersion).min().orElse(0L);
            return new long[]{cnt, maxTs, minVer};
        }

        private long[] refundFactStats() {
            long cnt = refundFacts.size();
            long maxTs = refundFacts.values().stream()
                    .mapToLong(RefundFactRow::snapshotUpdatedAtMs).max().orElse(-1L);
            long minVer = refundFacts.values().stream().mapToLong(RefundFactRow::aggregateVersion).min().orElse(0L);
            return new long[]{cnt, maxTs, minVer};
        }

        private static ResultSet resultSet(List<Object[]> rows) {
            final int[] cursor = {-1};
            final boolean[] lastWasNull = {false};
            return (ResultSet) Proxy.newProxyInstance(
                    ResultSet.class.getClassLoader(),
                    new Class<?>[]{ResultSet.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "close" -> null;
                        case "next" -> {
                            cursor[0]++;
                            yield cursor[0] < rows.size();
                        }
                        case "wasNull" -> lastWasNull[0];
                        case "getString" -> {
                            Object val = rows.get(cursor[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = val == null;
                            yield val == null ? null : val.toString();
                        }
                        case "getLong" -> {
                            Object val = rows.get(cursor[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = val == null;
                            yield val == null ? 0L : ((Number) val).longValue();
                        }
                        case "getInt" -> {
                            Object val = rows.get(cursor[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = val == null;
                            yield val == null ? 0 : ((Number) val).intValue();
                        }
                        case "getBoolean" -> {
                            Object val = rows.get(cursor[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = val == null;
                            yield val != null && (Boolean) val;
                        }
                        case "getBigDecimal" -> {
                            Object val = rows.get(cursor[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = val == null;
                            yield (BigDecimal) val;
                        }
                        default -> throw new UnsupportedOperationException("ResultSet." + method.getName());
                    });
        }
    }
}
