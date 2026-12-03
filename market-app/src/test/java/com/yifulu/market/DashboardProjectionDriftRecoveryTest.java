package com.yifulu.market;

import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.DashboardQueryService;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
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
import com.yifulu.market.infrastructure.json.RecordJsonCodec;
import com.yifulu.market.infrastructure.persistence.DashboardProjectionRebuild;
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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 零外部数据库（无 H2/SQLite）确定性 JDBC 协议测试：
 * 验证 {@link DashboardProjectionRebuild} 增量漂移追平、时钟回拨版本比对、孤儿行清理，
 * 以及 {@code JdbcDashboardProjection} 实时水位线熔断回退与旧版表结构平滑降级。
 */
class DashboardProjectionDriftRecoveryTest {
    private static final Instant NOW = Instant.parse("2026-06-15T10:00:00Z");
    private static final String SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    void cleanReadyProjectionSkipsRewriteAndServesFromFactTablesWithoutSnapshotScan() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new InMemoryProjectionJdbcHarness(SchemaMode.V8);

        try (var uow = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            List<Aggregate> fixtures = buildFixtures("cln");
            seedAll(uow, fixtures);
            seedAll(oracle, fixtures);
            uow.prepareCatalog();

            // Verify every TradeOrder/PaymentOrder/RefundOrder fact carries exact version & updated_at_ms.
            for (var entry : harness.snapshots.entrySet()) {
                String type = entry.getKey().type();
                String id = entry.getKey().id();
                SnapshotRow snap = entry.getValue();
                if ("TradeOrder".equals(type)) {
                    OrderFactRow fact = harness.orderFacts.get(id);
                    assertEquals(snap.version(), fact.aggregateVersion());
                    assertEquals(snap.updatedAtMs(), fact.snapshotUpdatedAtMs());
                } else if ("PaymentOrder".equals(type)) {
                    PaymentFactRow fact = harness.paymentFacts.get(id);
                    assertEquals(snap.version(), fact.aggregateVersion());
                    assertEquals(snap.updatedAtMs(), fact.snapshotUpdatedAtMs());
                } else if ("RefundOrder".equals(type)) {
                    RefundFactRow fact = harness.refundFacts.get(id);
                    assertEquals(snap.version(), fact.aggregateVersion());
                    assertEquals(snap.updatedAtMs(), fact.snapshotUpdatedAtMs());
                }
            }
        }

        harness.resetCounters();
        try (var restarted = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            seedAll(oracle, buildFixtures("cln"));
            restarted.prepareCatalog();

            assertEquals(0, harness.orderUpserts.get(), "Clean startup must rewrite 0 order facts");
            assertEquals(0, harness.paymentUpserts.get(), "Clean startup must rewrite 0 payment facts");
            assertEquals(0, harness.refundUpserts.get(), "Clean startup must rewrite 0 refund facts");

            var actualDash = dashboardService(restarted, codec);
            var oracleDash = dashboardService(oracle, codec);
            for (String window : List.of("24h", "7d", "30d", "all")) {
                assertEquals(
                        oracleDash.dashboard(new Actor("cln_admin"), "platform", null, window),
                        actualDash.dashboard(new Actor("cln_admin"), "platform", null, window));
                assertEquals(
                        oracleDash.dashboard(new Actor("cln_admin"), "merchant", "cln_m1", window),
                        actualDash.dashboard(new Actor("cln_admin"), "merchant", "cln_m1", window));
            }
            assertEquals(0, harness.tradeSnapshotPayloadQueries.get(),
                    "Projected dashboard reads must not scan TradeOrder/PaymentOrder/RefundOrder payloads");
        }
    }

    @Test
    void rollbackToLegacyWriterAndReupgradeWithClockSkewRepairsOnlyDriftedRowsEvenWhenReadyTrue() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new InMemoryProjectionJdbcHarness(SchemaMode.V8);

        var executingRefund = new RefundOrder("rb_r_exec", 0, "buyer-1", "rb_m1", "rb_o1", "rb_p1", "as-exec",
                4000L, "EXECUTING", "rb_ext_rexec", NOW.minusSeconds(1800), "op-1", "fin-1",
                NOW.minusSeconds(2400), null, "BANK", "PROCESSING");

        try (var v8Initial = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null)) {
            seedAll(v8Initial, buildFixtures("rb"));
            v8Initial.transact(tx -> {
                tx.save(executingRefund, -1);
                return null;
            });
            v8Initial.prepareCatalog();
        }
        assertTrue(harness.dashboardReadyRow);

        var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 2, 15000L, "TIER", "{}", "",
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var delivery = new Delivery(DeliveryMethod.SHIP, "回滚买家", "13800000000", "杭州市余杭区", "");
        var legacyOrder = new TradeOrder("rb_o_new", 0, "buyer-1", "rb_m1", "WHOLESALE", List.of(line),
                15000L, 0L, 15000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                RefundBudget.empty(), NOW.minusSeconds(300), NOW.plusSeconds(3600), SellerType.MERCHANT.name());
        var legacyPayment = new PaymentOrder("rb_p_new", 0, "buyer-1", "rb_m1", legacyOrder.id(), "BANK",
                "payee-1", 15000L, "SUCCEEDED", "rb_ext_pnew", NOW.minusSeconds(240), 0L);

        Instant beijingNextDay = Instant.parse("2026-06-14T16:30:00Z");
        var shippedOrder1 = new TradeOrder("rb_o1", 1, "buyer-1", "rb_m1", "WHOLESALE",
                List.of(new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 2, 10000L, "TIER", "{}", "",
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", null)),
                10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of("line-1", 2), Map.of(),
                RefundBudget.empty(), beijingNextDay, beijingNextDay.plusSeconds(3600), SellerType.MERCHANT.name());
        var succeededRefund = new RefundOrder("rb_r_exec", 1, "buyer-1", "rb_m1", "rb_o1", "rb_p1", "as-exec",
                4000L, "SUCCEEDED", "rb_ext_rexec", NOW.minusSeconds(1800), "op-1", "fin-1",
                NOW.minusSeconds(2400), NOW.minusSeconds(60), "BANK", "SUCCESS");

        // Simulate rollback to pre-V7 writer: keep ready=TRUE, even reuse old updatedAtMs on shippedOrder1 (clock skew!)
        long order1OldTs = harness.snapshots.get(new SnapshotKey("TradeOrder", "rb_o1")).updatedAtMs();
        harness.putRawSnapshot("TradeOrder", legacyOrder, codec, cipher, order1OldTs + 5000L);
        harness.putRawSnapshot("PaymentOrder", legacyPayment, codec, cipher, order1OldTs + 5001L);
        harness.putRawSnapshot("TradeOrder", shippedOrder1, codec, cipher, order1OldTs);
        harness.putRawSnapshot("RefundOrder", succeededRefund, codec, cipher, order1OldTs);
        harness.orderFacts.put(
                "rb_orphan_ord",
                new OrderFactRow("rb_orphan_ord", "rb_m1", "ACTIVE", "PAID", 1000L, 1, 0L, 1000L));

        try (Connection conn = harness.openConnection()) {
            var dryRun = DashboardProjectionRebuild.verifyOrRepair(conn, false, codec, cipher);
            assertFalse(dryRun.clean());
            assertEquals(new DashboardProjectionRebuild.Report(2L, 1L, 1L, 1L), dryRun);
        }

        harness.resetCounters();
        try (var reupgraded = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            reupgraded.prepareCatalog();

            // Only the 2 drifted orders, 1 missing payment, and 1 drifted refund may be upserted; 4 clean orders untouched!
            assertEquals(2, harness.orderUpserts.get());
            assertEquals(1, harness.paymentUpserts.get());
            assertEquals(1, harness.refundUpserts.get());
            assertFalse(harness.orderFacts.containsKey("rb_orphan_ord"));

            try (Connection conn = harness.openConnection()) {
                assertTrue(DashboardProjectionRebuild.verifyOrRepair(conn, false, codec, cipher).clean());
            }

            seedAll(oracle, buildFixtures("rb"));
            oracle.transact(tx -> {
                tx.save(executingRefund, -1);
                tx.save(legacyOrder, -1);
                tx.save(legacyPayment, -1);
                tx.save(shippedOrder1, 0L);
                tx.save(succeededRefund, 0L);
                return null;
            });

            var actualDash = dashboardService(reupgraded, codec);
            var oracleDash = dashboardService(oracle, codec);
            for (String window : List.of("24h", "7d", "30d", "all")) {
                assertEquals(
                        oracleDash.dashboard(new Actor("rb_admin"), "platform", null, window),
                        actualDash.dashboard(new Actor("rb_admin"), "platform", null, window));
                assertEquals(
                        oracleDash.dashboard(new Actor("rb_admin"), "merchant", "rb_m1", window),
                        actualDash.dashboard(new Actor("rb_admin"), "merchant", "rb_m1", window));
                assertEquals(
                        oracleDash.dashboard(new Actor("rb_admin"), "merchant", "rb_m2", window),
                        actualDash.dashboard(new Actor("rb_admin"), "merchant", "rb_m2", window));
            }
        }
    }

    @Test
    void liveMixedVersionWritesAndUnbackfilledVersionTriggerImmediateWatermarkFallbackThenSelfHeal() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new InMemoryProjectionJdbcHarness(SchemaMode.V8);

        try (var live = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                var oracle = new MemoryUnitOfWork()) {
            List<Aggregate> fixtures = buildFixtures("mv");
            seedAll(live, fixtures);
            seedAll(oracle, fixtures);
            live.prepareCatalog();

            var liveDash = dashboardService(live, codec);
            var oracleDash = dashboardService(oracle, codec);
            assertEquals(10000L, liveDash.dashboard(new Actor("mv_admin"), "platform", null, "7d").get("paidGmvCents"));

            // Case A: Concurrent pre-V7 writer inserts new paid order + payment directly into aggregate_snapshot.
            var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 1, 25000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var delivery = new Delivery(DeliveryMethod.SHIP, "混跑买家", "13800000000", "杭州市余杭区", "");
            var mixedOrder = new TradeOrder("mv_o_mix", 0, "buyer-1", "mv_m1", "WHOLESALE", List.of(line),
                    25000L, 0L, 25000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                    RefundBudget.empty(), NOW.minusSeconds(120), NOW.plusSeconds(3600), SellerType.MERCHANT.name());
            var mixedPayment = new PaymentOrder("mv_p_mix", 0, "buyer-1", "mv_m1", mixedOrder.id(), "BANK",
                    "payee-1", 25000L, "SUCCEEDED", "mv_ext_pmix", NOW.minusSeconds(60), 0L);

            long ts = System.currentTimeMillis() + 80_000L;
            harness.putRawSnapshot("TradeOrder", mixedOrder, codec, cipher, ts);
            harness.putRawSnapshot("PaymentOrder", mixedPayment, codec, cipher, ts + 1L);
            oracle.transact(tx -> {
                tx.save(mixedOrder, -1);
                tx.save(mixedPayment, -1);
                return null;
            });

            var fallback7d = liveDash.dashboard(new Actor("mv_admin"), "platform", null, "7d");
            assertEquals(35000L, fallback7d.get("paidGmvCents"));
            assertEquals(oracleDash.dashboard(new Actor("mv_admin"), "platform", null, "7d"), fallback7d);
            assertFalse(harness.orderFacts.containsKey(mixedOrder.id()),
                    "First read-only call must fail safe via watermark fallback before fact table repair");

            // Watermark drift invalidated dashboardReady; prepareCatalog() heals fact tables!
            live.prepareCatalog();
            assertTrue(harness.orderFacts.containsKey(mixedOrder.id()));
            assertTrue(harness.paymentFacts.containsKey(mixedPayment.id()));

            // Case B: In-place update changing MAX(updated_at_ms) without row count change also triggers fallback.
            var shippedMix = new TradeOrder("mv_o_mix", 1, "buyer-1", "mv_m1", "WHOLESALE", List.of(line),
                    25000L, 0L, 25000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of("line-1", 1), Map.of(),
                    RefundBudget.empty(), NOW.minusSeconds(120), NOW.plusSeconds(3600), SellerType.MERCHANT.name());
            harness.putRawSnapshot("TradeOrder", shippedMix, codec, cipher, ts + 999L);
            oracle.transact(tx -> {
                tx.save(shippedMix, 0L);
                return null;
            });

            var fallbackM1 = liveDash.dashboard(new Actor("mv_admin"), "merchant", "mv_m1", "all");
            assertEquals(1L, fallbackM1.get("pendingShipments"));
            assertEquals(oracleDash.dashboard(new Actor("mv_admin"), "merchant", "mv_m1", "all"), fallbackM1);
            assertEquals(0L, harness.orderFacts.get("mv_o_mix").aggregateVersion(),
                    "Fact row was still stale during read-only fallback");

            live.prepareCatalog();
            assertEquals(1L, harness.orderFacts.get("mv_o_mix").aggregateVersion());

            // Case C: Pre-V8 unbackfilled fact row with aggregate_version = -1 triggers fallback until healed.
            OrderFactRow cur = harness.orderFacts.get("mv_o_mix");
            harness.orderFacts.put("mv_o_mix", new OrderFactRow(
                    cur.orderId(), cur.merchantId(), cur.orderState(), cur.paymentState(),
                    cur.createdAtMs(), cur.pendingShipment(), -1L, cur.snapshotUpdatedAtMs()));
            harness.resetCounters();
            assertEquals(
                    oracleDash.dashboard(new Actor("mv_admin"), "platform", null, "7d"),
                    liveDash.dashboard(new Actor("mv_admin"), "platform", null, "7d"));
            assertTrue(harness.tradeSnapshotPayloadQueries.get() > 0,
                    "MIN(aggregate_version) < 0 must force authoritative snapshot fallback");
            live.prepareCatalog();
            assertEquals(1L, harness.orderFacts.get("mv_o_mix").aggregateVersion());
        }
    }

    @Test
    void legacyPreV8AndPreV7SchemasDegradeGracefullyWithoutSqlErrors() {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);

        for (SchemaMode legacyMode : List.of(SchemaMode.LEGACY_V7_NO_V8_COLUMNS, SchemaMode.LEGACY_V5_NO_DASH_TABLES)) {
            var harness = new InMemoryProjectionJdbcHarness(legacyMode);
            try (var uow = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null);
                    var oracle = new MemoryUnitOfWork()) {
                List<Aggregate> fixtures = buildFixtures("leg");
                seedAll(uow, fixtures);
                seedAll(oracle, fixtures);
                uow.prepareCatalog();

                var actualDash = dashboardService(uow, codec);
                var oracleDash = dashboardService(oracle, codec);
                assertEquals(
                        oracleDash.dashboard(new Actor("leg_admin"), "platform", null, "7d"),
                        actualDash.dashboard(new Actor("leg_admin"), "platform", null, "7d"),
                        "Legacy mode " + legacyMode + " must degrade cleanly to snapshot oracle");
            }
        }
    }

    @Test
    void versionGuardNeverDowngradesHigherProjectedAggregateVersion() throws Exception {
        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret(SECRET, codec, false);
        var harness = new InMemoryProjectionJdbcHarness(SchemaMode.V8);

        try (var uow = new JdbcUnitOfWork(harness::openConnection, codec, cipher, null)) {
            seedAll(uow, buildFixtures("vg"));
            uow.prepareCatalog();

            // Advance vg_o1 from version 0 -> 1 -> 2 (fully shipped).
            var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 2, 10000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var delivery = new Delivery(DeliveryMethod.SHIP, "测试收货人", "13800000000", "杭州市余杭区", "");
            Instant beijingNextDay = Instant.parse("2026-06-14T16:30:00Z");
            var v2Shipped = new TradeOrder("vg_o1", 2, "buyer-1", "vg_m1", "WHOLESALE", List.of(line),
                    10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of("line-1", 2), Map.of(),
                    RefundBudget.empty(), beijingNextDay, beijingNextDay.plusSeconds(3600), SellerType.MERCHANT.name());
            uow.transact(tx -> {
                tx.save(v2Shipped, 0L);
                return null;
            });
            assertEquals(2L, harness.orderFacts.get("vg_o1").aggregateVersion());
            assertEquals(0, harness.orderFacts.get("vg_o1").pendingShipment());

            // Simulate a stale v1 replay attempting to upsert an older version into dashboard_order_fact.
            try (Connection conn = harness.openConnection();
                    PreparedStatement ps = conn.prepareStatement(
                            "INSERT INTO dashboard_order_fact"
                                    + "(order_id,merchant_id,order_state,payment_state,created_at_ms,pending_shipment,"
                                    + "aggregate_version,snapshot_updated_at_ms) VALUES(?,?,?,?,?,?,?,?)")) {
                ps.setString(1, "vg_o1");
                ps.setString(2, "vg_m1");
                ps.setString(3, "ACTIVE");
                ps.setString(4, "PAID");
                ps.setLong(5, beijingNextDay.toEpochMilli());
                ps.setInt(6, 1);
                ps.setLong(7, 1L);
                ps.setLong(8, 100L);
                ps.executeUpdate();
            }
            assertEquals(2L, harness.orderFacts.get("vg_o1").aggregateVersion(),
                    "Lower aggregate_version must never clobber newer projected state");
            assertEquals(0, harness.orderFacts.get("vg_o1").pendingShipment());
        }
    }

    private static List<Aggregate> buildFixtures(String prefix) {
        String adminId = prefix + "_admin";
        String m1 = prefix + "_m1";
        String m2 = prefix + "_m2";
        var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 2, 10000L, "TIER", "{}", "",
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var delivery = new Delivery(DeliveryMethod.SHIP, "测试收货人", "13800000000", "杭州市余杭区", "");
        var heldBudget = new RefundBudget(
                Map.of("line-1", 1), Map.of(), Map.of("line-1", 2000L), Map.of(), 0L, 0L,
                Map.of(), Map.of(), Map.of());

        Instant beijingNextDay = Instant.parse("2026-06-14T16:30:00Z");
        var o1 = new TradeOrder(prefix + "_o1", 0, "buyer-1", m1, "WHOLESALE", List.of(line),
                10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                RefundBudget.empty(), beijingNextDay, beijingNextDay.plusSeconds(3600), SellerType.MERCHANT.name());
        var p1 = new PaymentOrder(prefix + "_p1", 0, "buyer-1", m1, o1.id(), "BANK", "payee-1",
                10000L, "SUCCEEDED", prefix + "_ext_p1", beijingNextDay, 0L);

        Instant twentyDaysAgo = NOW.minusSeconds(20L * 86400);
        var o2 = new TradeOrder(prefix + "_o2", 0, "buyer-1", m1, "WHOLESALE", List.of(line),
                10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of("line-1", 1), Map.of(),
                heldBudget, twentyDaysAgo, twentyDaysAgo.plusSeconds(3600), SellerType.MERCHANT.name());
        var p2 = new PaymentOrder(prefix + "_p2", 0, "buyer-1", m1, o2.id(), "BANK", "payee-1",
                10000L, "SUCCEEDED", prefix + "_ext_p2", twentyDaysAgo, 0L);
        var r2 = new RefundOrder(prefix + "_r2", 0, "buyer-1", m1, o2.id(), p2.id(), "as-2",
                12000L, "SUCCEEDED", prefix + "_ext_r2", NOW.minusSeconds(3600), "op-1", "fin-1",
                NOW.minusSeconds(7200), NOW.minusSeconds(3600), "BANK", "SUCCESS");

        var o3 = new TradeOrder(prefix + "_o3", 0, "buyer-1", m2, "WHOLESALE", List.of(line),
                10000L, 0L, 10000L, delivery, "payee-2", "PAYMENT_EXCEPTION", "UNPAID", Map.of(), Map.of(),
                RefundBudget.empty(), NOW.minusSeconds(7200), NOW.minusSeconds(3600), SellerType.MERCHANT.name());
        var p3 = new PaymentOrder(prefix + "_p3", 0, "buyer-1", m2, o3.id(), "BANK", "payee-2",
                8000L, "SUCCEEDED", prefix + "_ext_p3", NOW.minusSeconds(1800), 0L);
        var r3 = new RefundOrder(prefix + "_r3", 0, "buyer-1", m2, o3.id(), p3.id(), "as-3",
                3000L, "SUCCEEDED", prefix + "_ext_r3", NOW.minusSeconds(900), "op-1", "fin-1",
                NOW.minusSeconds(1200), null, "BANK", "SUCCESS");

        var o4 = new TradeOrder(prefix + "_o4", 0, "buyer-1", m1, "WHOLESALE", List.of(line),
                10000L, 0L, 10000L, delivery, "payee-1", "PENDING_PAYMENT", "UNPAID", Map.of(), Map.of(),
                RefundBudget.empty(), NOW.minusSeconds(600), NOW.plusSeconds(3600), SellerType.MERCHANT.name());
        var o5 = new TradeOrder(prefix + "_o5", 0, "buyer-1", m1, "WHOLESALE", List.of(line),
                10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of("line-1", 2), Map.of(),
                RefundBudget.empty(), NOW.minusSeconds(40000), NOW.plusSeconds(3600), SellerType.MERCHANT.name());

        return List.of(
                new UserAccount(adminId, 0, adminId, "hash", "", Set.of("STAFF"), true),
                new Merchant(m1, 0, adminId, "商家M1", "LIC-M1", Set.of("hardware"),
                        Map.of(adminId, Set.of("OWNER")), "ACTIVE", "", "payee-1", false, SellerType.MERCHANT),
                new Merchant(m2, 0, adminId, "商家M2", "LIC-M2", Set.of("hardware"),
                        Map.of(adminId, Set.of("OWNER")), "ACTIVE", "", "payee-2", false, SellerType.MERCHANT),
                new RoleDefinition(prefix + "_pr", 0, "PLATFORM", "", "DP_PLAT", "DP Platform",
                        Set.of("platform.order.read", "platform.reconciliation.read", "platform.payment.verify"), true),
                new RoleBinding(prefix + "_pb", 0, adminId, "PLATFORM", "", prefix + "_pr", true),
                new RoleDefinition(prefix + "_mr1", 0, "MERCHANT", m1, "DP_M1", "DP M1",
                        Set.of("merchant.order.read", "merchant.order.ship"), true),
                new RoleBinding(prefix + "_mb1", 0, adminId, "MERCHANT", m1, prefix + "_mr1", true),
                new RoleDefinition(prefix + "_mr2", 0, "MERCHANT", m2, "DP_M2", "DP M2",
                        Set.of("merchant.order.read", "merchant.order.ship"), true),
                new RoleBinding(prefix + "_mb2", 0, adminId, "MERCHANT", m2, prefix + "_mr2", true),
                o1, p1, o2, p2, r2, o3, p3, r3, o4, o5);
    }

    private static void seedAll(UnitOfWork uow, List<Aggregate> aggregates) {
        uow.transact(tx -> {
            for (var item : aggregates) {
                tx.save(item, -1);
            }
            return null;
        });
    }

    private static DashboardQueryService dashboardService(UnitOfWork uow, RecordJsonCodec codec) {
        var support = new CaseSupport(
                uow,
                codec,
                new SecurityAdapter(SECRET),
                Clock.fixed(NOW, ZoneOffset.UTC),
                Settings.local());
        return new DashboardQueryService(support);
    }

    private enum SchemaMode {
        V8, LEGACY_V7_NO_V8_COLUMNS, LEGACY_V5_NO_DASH_TABLES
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

    private static final class InMemoryProjectionJdbcHarness {
        private final SchemaMode mode;
        final NavigableMap<SnapshotKey, SnapshotRow> snapshots = new TreeMap<>();
        final NavigableMap<String, OrderFactRow> orderFacts = new TreeMap<>();
        final NavigableMap<String, PaymentFactRow> paymentFacts = new TreeMap<>();
        final NavigableMap<String, RefundFactRow> refundFacts = new TreeMap<>();
        boolean dashboardReadyRow = false;

        final AtomicInteger orderUpserts = new AtomicInteger();
        final AtomicInteger paymentUpserts = new AtomicInteger();
        final AtomicInteger refundUpserts = new AtomicInteger();
        final AtomicInteger tradeSnapshotPayloadQueries = new AtomicInteger();

        InMemoryProjectionJdbcHarness(SchemaMode mode) {
            this.mode = mode;
        }

        void resetCounters() {
            orderUpserts.set(0);
            paymentUpserts.set(0);
            refundUpserts.set(0);
            tradeSnapshotPayloadQueries.set(0);
        }

        void putRawSnapshot(
                String type,
                Aggregate aggregate,
                RecordJsonCodec codec,
                AggregateEnvelopeCipher cipher,
                long updatedAtMs) {
            String encoded = cipher.encrypt(type, aggregate.id(), codec.encode(aggregate));
            snapshots.put(
                    new SnapshotKey(type, aggregate.id()),
                    new SnapshotRow(
                            type,
                            aggregate.id(),
                            aggregate.ownerId(),
                            aggregate.merchantId(),
                            aggregate.state(),
                            aggregate.version(),
                            encoded,
                            1,
                            updatedAtMs));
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
            if (sql.startsWith("SELECT ready FROM catalog_rebuild_state")) {
                return resultSet(List.<Object[]>of(new Object[]{Boolean.TRUE}));
            }
            if (sql.startsWith("SELECT EXISTS(SELECT 1 FROM catalog_projection")) {
                return resultSet(List.<Object[]>of(new Object[]{Boolean.FALSE}));
            }
            if (sql.startsWith("SELECT ready FROM dashboard_rebuild_state")) {
                requireDashTables();
                return resultSet(List.<Object[]>of(new Object[]{dashboardReadyRow}));
            }
            if (sql.startsWith("SELECT (SELECT ready FROM dashboard_rebuild_state WHERE generation=1),")) {
                requireDashTables();
                requireV8Columns();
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
                requireDashTables();
                requireV8Columns();
                boolean drifted = countDrifted("TradeOrder") > 0
                        || countOrphans("TradeOrder") > 0
                        || countDrifted("PaymentOrder") > 0
                        || countOrphans("PaymentOrder") > 0
                        || countDrifted("RefundOrder") > 0
                        || countOrphans("RefundOrder") > 0;
                return resultSet(List.<Object[]>of(new Object[]{drifted}));
            }
            if (sql.startsWith("SELECT COUNT(*) FROM dashboard_order_fact f LEFT JOIN aggregate_snapshot s")) {
                requireDashTables();
                return resultSet(List.<Object[]>of(new Object[]{countOrphans("TradeOrder")}));
            }
            if (sql.startsWith("SELECT COUNT(*) FROM dashboard_payment_fact f LEFT JOIN aggregate_snapshot s")) {
                requireDashTables();
                return resultSet(List.<Object[]>of(new Object[]{countOrphans("PaymentOrder")}));
            }
            if (sql.startsWith("SELECT COUNT(*) FROM dashboard_refund_fact f LEFT JOIN aggregate_snapshot s")) {
                requireDashTables();
                return resultSet(List.<Object[]>of(new Object[]{countOrphans("RefundOrder")}));
            }
            throw new UnsupportedOperationException("Unhandled Statement.executeQuery: " + sql);
        }

        private int executeStatementUpdate(String sql) throws SQLException {
            if (sql.startsWith("UPDATE dashboard_rebuild_state SET ready=TRUE")) {
                requireDashTables();
                dashboardReadyRow = true;
                return 1;
            }
            if (sql.startsWith("INSERT INTO dashboard_rebuild_state")) {
                requireDashTables();
                return 1;
            }
            if (sql.startsWith("DELETE f FROM dashboard_order_fact f")) {
                requireDashTables();
                return deleteOrphans("TradeOrder");
            }
            if (sql.startsWith("DELETE f FROM dashboard_payment_fact f")) {
                requireDashTables();
                return deleteOrphans("PaymentOrder");
            }
            if (sql.startsWith("DELETE f FROM dashboard_refund_fact f")) {
                requireDashTables();
                return deleteOrphans("RefundOrder");
            }
            throw new UnsupportedOperationException("Unhandled Statement.executeUpdate: " + sql);
        }

        private PreparedStatement prepareStatement(String sql) {
            final Map<Integer, Object> params = new HashMap<>();
            return (PreparedStatement) Proxy.newProxyInstance(
                    PreparedStatement.class.getClassLoader(),
                    new Class<?>[]{PreparedStatement.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "close" -> null;
                        case "setString", "setLong", "setInt" -> {
                            params.put((Integer) args[0], args[1]);
                            yield null;
                        }
                        case "setNull" -> {
                            params.put((Integer) args[0], null);
                            yield null;
                        }
                        case "executeUpdate" -> executePreparedUpdate(sql, params);
                        case "executeQuery" -> executePreparedQuery(sql, params);
                        default -> throw new UnsupportedOperationException("PreparedStatement." + method.getName());
                    });
        }

        private int executePreparedUpdate(String sql, Map<Integer, Object> params) throws SQLException {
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
            if (sql.startsWith("UPDATE catalog_projection")) {
                return 0;
            }
            if (sql.startsWith("INSERT INTO dashboard_order_fact")) {
                requireDashTables();
                boolean hasV8 = sql.contains("aggregate_version");
                if (hasV8) {
                    requireV8Columns();
                }
                String orderId = (String) params.get(1);
                String merchantId = (String) params.get(2);
                String orderState = (String) params.get(3);
                String paymentState = (String) params.get(4);
                long createdAtMs = ((Number) params.get(5)).longValue();
                int pending = ((Number) params.get(6)).intValue();
                long aggVer = hasV8 ? ((Number) params.get(7)).longValue() : -1L;
                long snapTs = hasV8 ? ((Number) params.get(8)).longValue() : 0L;
                OrderFactRow prev = orderFacts.get(orderId);
                if (prev == null || !hasV8 || aggVer >= prev.aggregateVersion()) {
                    orderFacts.put(orderId, new OrderFactRow(
                            orderId, merchantId, orderState, paymentState, createdAtMs, pending, aggVer, snapTs));
                }
                orderUpserts.incrementAndGet();
                return 1;
            }
            if (sql.startsWith("INSERT INTO dashboard_payment_fact")) {
                requireDashTables();
                boolean hasV8 = sql.contains("aggregate_version");
                if (hasV8) {
                    requireV8Columns();
                }
                String paymentId = (String) params.get(1);
                String orderId = (String) params.get(2);
                String merchantId = (String) params.get(3);
                String paymentState = (String) params.get(4);
                long amount = ((Number) params.get(5)).longValue();
                Long paidAt = params.get(6) == null ? null : ((Number) params.get(6)).longValue();
                String paidDay = (String) params.get(7);
                long aggVer = hasV8 ? ((Number) params.get(8)).longValue() : -1L;
                long snapTs = hasV8 ? ((Number) params.get(9)).longValue() : 0L;
                PaymentFactRow prev = paymentFacts.get(paymentId);
                if (prev == null || !hasV8 || aggVer >= prev.aggregateVersion()) {
                    paymentFacts.put(paymentId, new PaymentFactRow(
                            paymentId, orderId, merchantId, paymentState, amount, paidAt, paidDay, aggVer, snapTs));
                }
                paymentUpserts.incrementAndGet();
                return 1;
            }
            if (sql.startsWith("INSERT INTO dashboard_refund_fact")) {
                requireDashTables();
                boolean hasV8 = sql.contains("aggregate_version");
                if (hasV8) {
                    requireV8Columns();
                }
                String refundId = (String) params.get(1);
                String orderId = (String) params.get(2);
                String merchantId = (String) params.get(3);
                String refundState = (String) params.get(4);
                long amount = ((Number) params.get(5)).longValue();
                Long effectiveAt = params.get(6) == null ? null : ((Number) params.get(6)).longValue();
                long aggVer = hasV8 ? ((Number) params.get(7)).longValue() : -1L;
                long snapTs = hasV8 ? ((Number) params.get(8)).longValue() : 0L;
                RefundFactRow prev = refundFacts.get(refundId);
                if (prev == null || !hasV8 || aggVer >= prev.aggregateVersion()) {
                    refundFacts.put(refundId, new RefundFactRow(
                            refundId, orderId, merchantId, refundState, amount, effectiveAt, aggVer, snapTs));
                }
                refundUpserts.incrementAndGet();
                return 1;
            }
            throw new UnsupportedOperationException("Unhandled PreparedStatement.executeUpdate: " + sql);
        }

        private ResultSet executePreparedQuery(String sql, Map<Integer, Object> params) throws SQLException {
            if (sql.startsWith("SELECT listing_id FROM catalog_projection")) {
                return resultSet(List.of());
            }
            if (sql.startsWith("SELECT payload,payload_schema_version FROM aggregate_snapshot")) {
                String type = (String) params.get(1);
                String id = (String) params.get(2);
                SnapshotRow row = snapshots.get(new SnapshotKey(type, id));
                if (row == null) {
                    return resultSet(List.of());
                }
                return resultSet(List.<Object[]>of(new Object[]{row.payload(), row.schemaVersion()}));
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
            if (sql.startsWith("SELECT COUNT(*) FROM aggregate_snapshot s LEFT JOIN ")) {
                requireDashTables();
                requireV8Columns();
                String type = (String) params.get(1);
                return resultSet(List.<Object[]>of(new Object[]{countDrifted(type)}));
            }
            if (sql.startsWith("SELECT s.aggregate_id,s.version,s.updated_at_ms,s.payload_schema_version,s.payload")) {
                requireDashTables();
                requireV8Columns();
                String type = (String) params.get(1);
                String afterId = sql.contains("AND s.aggregate_id>?") ? (String) params.get(2) : null;
                return queryDriftedBatch(type, afterId);
            }
            if (sql.startsWith("SELECT COUNT(*) FROM dashboard_order_fact WHERE") && sql.contains("created_at_ms")) {
                requireDashTables();
                boolean byMerchant = sql.contains("merchant_id=?");
                String merchant = byMerchant ? (String) params.get(1) : null;
                long start = ((Number) params.get(byMerchant ? 2 : 1)).longValue();
                long end = ((Number) params.get(byMerchant ? 3 : 2)).longValue();
                long count = orderFacts.values().stream()
                        .filter(r -> (merchant == null || r.merchantId().equals(merchant))
                                && r.createdAtMs() >= start && r.createdAtMs() <= end)
                        .count();
                return resultSet(List.<Object[]>of(new Object[]{count}));
            }
            if (sql.startsWith("SELECT order_state,COUNT(*) FROM dashboard_order_fact")) {
                requireDashTables();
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
                requireDashTables();
                String merchant = sql.contains("merchant_id=?") ? (String) params.get(1) : null;
                long count = orderFacts.values().stream()
                        .filter(r -> (merchant == null || r.merchantId().equals(merchant))
                                && "ACTIVE".equals(r.orderState()) && r.pendingShipment() == 1)
                        .count();
                return resultSet(List.<Object[]>of(new Object[]{count}));
            }
            if (sql.startsWith("SELECT COALESCE(SUM(amount_cents),0) FROM dashboard_payment_fact")) {
                requireDashTables();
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
                requireDashTables();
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
                requireDashTables();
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
            throw new UnsupportedOperationException("Unhandled PreparedStatement.executeQuery: " + sql);
        }

        private ResultSet queryAggregateSnapshots(String sql, Map<Integer, Object> params) {
            int idx = 1;
            String type = (String) params.get(idx++);
            if ("TradeOrder".equals(type) || "PaymentOrder".equals(type) || "RefundOrder".equals(type)) {
                tradeSnapshotPayloadQueries.incrementAndGet();
            }
            String owner = sql.contains("AND owner_id=?") ? (String) params.get(idx++) : null;
            String merchant = sql.contains("AND merchant_id=?") ? (String) params.get(idx++) : null;
            String state = sql.contains("AND aggregate_state=?") ? (String) params.get(idx++) : null;
            String afterId = sql.contains("AND aggregate_id>?") ? (String) params.get(idx++) : null;
            int limit = ((Number) params.get(idx)).intValue();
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
            return resultSet(out);
        }

        private ResultSet queryDriftedBatch(String type, String afterId) {
            var out = new ArrayList<Object[]>();
            for (SnapshotRow row : snapshots.values()) {
                if (!row.type().equals(type)) {
                    continue;
                }
                if (afterId != null && row.id().compareTo(afterId) <= 0) {
                    continue;
                }
                if (isDrifted(row)) {
                    out.add(new Object[]{
                            row.id(), row.version(), row.updatedAtMs(), row.schemaVersion(), row.payload()
                    });
                    if (out.size() >= 200) {
                        break;
                    }
                }
            }
            return resultSet(out);
        }

        private boolean isDrifted(SnapshotRow snap) {
            return switch (snap.type()) {
                case "TradeOrder" -> {
                    OrderFactRow f = orderFacts.get(snap.id());
                    yield f == null
                            || f.aggregateVersion() != snap.version()
                            || f.snapshotUpdatedAtMs() != snap.updatedAtMs();
                }
                case "PaymentOrder" -> {
                    PaymentFactRow f = paymentFacts.get(snap.id());
                    yield f == null
                            || f.aggregateVersion() != snap.version()
                            || f.snapshotUpdatedAtMs() != snap.updatedAtMs();
                }
                case "RefundOrder" -> {
                    RefundFactRow f = refundFacts.get(snap.id());
                    yield f == null
                            || f.aggregateVersion() != snap.version()
                            || f.snapshotUpdatedAtMs() != snap.updatedAtMs();
                }
                default -> false;
            };
        }

        private long countDrifted(String type) {
            return snapshots.values().stream()
                    .filter(r -> r.type().equals(type) && isDrifted(r))
                    .count();
        }

        private long countOrphans(String type) {
            return switch (type) {
                case "TradeOrder" -> orderFacts.keySet().stream()
                        .filter(id -> !snapshots.containsKey(new SnapshotKey("TradeOrder", id)))
                        .count();
                case "PaymentOrder" -> paymentFacts.keySet().stream()
                        .filter(id -> !snapshots.containsKey(new SnapshotKey("PaymentOrder", id)))
                        .count();
                case "RefundOrder" -> refundFacts.keySet().stream()
                        .filter(id -> !snapshots.containsKey(new SnapshotKey("RefundOrder", id)))
                        .count();
                default -> 0L;
            };
        }

        private int deleteOrphans(String type) {
            int deleted = 0;
            if ("TradeOrder".equals(type)) {
                var it = orderFacts.keySet().iterator();
                while (it.hasNext()) {
                    if (!snapshots.containsKey(new SnapshotKey("TradeOrder", it.next()))) {
                        it.remove();
                        deleted++;
                    }
                }
            } else if ("PaymentOrder".equals(type)) {
                var it = paymentFacts.keySet().iterator();
                while (it.hasNext()) {
                    if (!snapshots.containsKey(new SnapshotKey("PaymentOrder", it.next()))) {
                        it.remove();
                        deleted++;
                    }
                }
            } else if ("RefundOrder".equals(type)) {
                var it = refundFacts.keySet().iterator();
                while (it.hasNext()) {
                    if (!snapshots.containsKey(new SnapshotKey("RefundOrder", it.next()))) {
                        it.remove();
                        deleted++;
                    }
                }
            }
            return deleted;
        }

        private long[] snapshotStats(String type) {
            long count = 0L;
            long maxTs = -1L;
            for (SnapshotRow row : snapshots.values()) {
                if (row.type().equals(type)) {
                    count++;
                    maxTs = Math.max(maxTs, row.updatedAtMs());
                }
            }
            return new long[]{count, count == 0 ? -1L : maxTs};
        }

        private long[] orderFactStats() {
            if (orderFacts.isEmpty()) {
                return new long[]{0L, -1L, 0L};
            }
            long maxTs = orderFacts.values().stream().mapToLong(OrderFactRow::snapshotUpdatedAtMs).max().orElse(-1L);
            long minVer = orderFacts.values().stream().mapToLong(OrderFactRow::aggregateVersion).min().orElse(0L);
            return new long[]{orderFacts.size(), maxTs, minVer};
        }

        private long[] paymentFactStats() {
            if (paymentFacts.isEmpty()) {
                return new long[]{0L, -1L, 0L};
            }
            long maxTs = paymentFacts.values().stream()
                    .mapToLong(PaymentFactRow::snapshotUpdatedAtMs).max().orElse(-1L);
            long minVer = paymentFacts.values().stream()
                    .mapToLong(PaymentFactRow::aggregateVersion).min().orElse(0L);
            return new long[]{paymentFacts.size(), maxTs, minVer};
        }

        private long[] refundFactStats() {
            if (refundFacts.isEmpty()) {
                return new long[]{0L, -1L, 0L};
            }
            long maxTs = refundFacts.values().stream().mapToLong(RefundFactRow::snapshotUpdatedAtMs).max().orElse(-1L);
            long minVer = refundFacts.values().stream().mapToLong(RefundFactRow::aggregateVersion).min().orElse(0L);
            return new long[]{refundFacts.size(), maxTs, minVer};
        }

        private void requireDashTables() throws SQLException {
            if (mode == SchemaMode.LEGACY_V5_NO_DASH_TABLES) {
                throw new SQLException("Table dashboard_rebuild_state doesn't exist", "42S02", 1146);
            }
        }

        private void requireV8Columns() throws SQLException {
            if (mode == SchemaMode.LEGACY_V7_NO_V8_COLUMNS) {
                throw new SQLException("Unknown column 'aggregate_version'", "42S22", 1054);
            }
        }

        private static ResultSet resultSet(List<Object[]> rows) {
            final int[] index = {-1};
            final boolean[] lastWasNull = {false};
            return (ResultSet) Proxy.newProxyInstance(
                    ResultSet.class.getClassLoader(),
                    new Class<?>[]{ResultSet.class},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "close" -> null;
                        case "next" -> {
                            index[0]++;
                            yield index[0] < rows.size();
                        }
                        case "wasNull" -> lastWasNull[0];
                        case "getBoolean" -> {
                            Object val = rows.get(index[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = (val == null);
                            yield val != null && (Boolean) val;
                        }
                        case "getLong" -> {
                            Object val = rows.get(index[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = (val == null);
                            yield val == null ? 0L : ((Number) val).longValue();
                        }
                        case "getInt" -> {
                            Object val = rows.get(index[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = (val == null);
                            yield val == null ? 0 : ((Number) val).intValue();
                        }
                        case "getString" -> {
                            Object val = rows.get(index[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = (val == null);
                            yield Objects.toString(val, null);
                        }
                        case "getBigDecimal" -> {
                            Object val = rows.get(index[0])[(Integer) args[0] - 1];
                            lastWasNull[0] = (val == null);
                            yield (BigDecimal) val;
                        }
                        default -> throw new UnsupportedOperationException("ResultSet." + method.getName());
                    });
        }
    }
}
