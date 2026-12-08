package com.yifulu.market;

import com.yifulu.market.app.spring.MarketFlywayMigrator;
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
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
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
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 真实 MySQL V7/V8 无 PII 经营看板事实投影端到端验证（独立临时库 + Flyway V1..V8，测完自动 DROP）：
 * <ol>
 *   <li>与内存快照权威基准（Memory Oracle）逐字段完全等价（含迟到款、跨窗口负净收、待发阻塞、北京时间跨日、多商家隔离）；</li>
 *   <li>存量 V6→V8 升级时自动一次性回填（dashboard_rebuild_state.ready FALSE→TRUE）；</li>
 *   <li>升级至 V8 后回滚旧版直写/改写快照、再升级回 V8（ready=TRUE 保持不变）时按版本与水位线增量追平；</li>
 *   <li>意外新旧版本混跑写快照时，读路径水位线守卫实时回退权威快照（零陈旧 GMV）并在后续准备阶段自动追平。</li>
 * </ol>
 */
class DashboardProjectionMySqlIT {
    private static final Instant NOW = Instant.parse("2026-06-15T10:00:00Z");
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");

    private record CapturedQuery(String sql, List<Object> params) {}

    private record ExplainRow(String table, String accessType, String key, String extra) {}

    @FunctionalInterface
    private interface EphemeralDbAction {
        void run(String ephemeralUrl, String user, String password, String suffix) throws Exception;
    }

    @Test
    void mysqlV7ProjectionMatchesJavaOracleBitForBitAcrossScopesAndWindows() throws Exception {
        withEphemeralV7Database((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            var cipher = AggregateEnvelopeCipher.fromDerivedSecret("0123456789abcdef0123456789abcdef", codec, false);
            String prefix = "dp_" + suffix;
            String adminId = prefix + "_admin";
            String m1 = prefix + "_m1";
            String m2 = prefix + "_m2";

            try (var mysql = new JdbcUnitOfWork(url, user, password, codec, cipher);
                    var memory = new MemoryUnitOfWork()) {
                List<Aggregate> fixtures = buildComplexFixtures(prefix, adminId, m1, m2);
                seedAll(mysql, fixtures);
                seedAll(memory, fixtures);

                var mysqlDash = dashboardService(mysql, codec);
                var oracleDash = dashboardService(memory, codec);

                for (String window : List.of("24h", "7d", "30d", "all")) {
                    var mysqlPlatform = mysqlDash.dashboard(new Actor(adminId), "platform", null, window);
                    var oraclePlatform = oracleDash.dashboard(new Actor(adminId), "platform", null, window);
                    assertEquals(oraclePlatform, mysqlPlatform, "Platform mismatch on window=" + window);

                    var mysqlM1 = mysqlDash.dashboard(new Actor(adminId), "merchant", m1, window);
                    var oracleM1 = oracleDash.dashboard(new Actor(adminId), "merchant", m1, window);
                    assertEquals(oracleM1, mysqlM1, "Merchant m1 mismatch on window=" + window);

                    var mysqlM2 = mysqlDash.dashboard(new Actor(adminId), "merchant", m2, window);
                    var oracleM2 = oracleDash.dashboard(new Actor(adminId), "merchant", m2, window);
                    assertEquals(oracleM2, mysqlM2, "Merchant m2 mismatch on window=" + window);
                }

                var p7d = mysqlDash.dashboard(new Actor(adminId), "platform", null, "7d");
                assertEquals(18000L, p7d.get("confirmedPaymentCents"));
                assertEquals(10000L, p7d.get("paidGmvCents"));
                assertEquals(1L, p7d.get("paidOrders"));
                assertEquals(15000L, p7d.get("refundedCents"));
                assertEquals(-2000L, p7d.get("netPaidCents"));
                @SuppressWarnings("unchecked")
                var paidByDay = (Map<String, Map<String, Long>>) p7d.get("paidByDay");
                assertTrue(paidByDay.containsKey("2026-06-15"),
                        "2026-06-14T16:30:00Z must bucket into 2026-06-15 in Asia/Shanghai");

                var m1All = mysqlDash.dashboard(new Actor(adminId), "merchant", m1, "all");
                assertEquals(1L, m1All.get("pendingShipments"),
                        "Only active order without held refund and with remaining shippable qty counts");
            }
        });
    }

    @Test
    void mysqlV7AutoBackfillsLegacySnapshotRowsWhenRebuildStateIsNotReady() throws Exception {
        withEphemeralV7Database((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            var cipher = AggregateEnvelopeCipher.fromDerivedSecret("0123456789abcdef0123456789abcdef", codec, false);
            String prefix = "bf_" + suffix;
            String adminId = prefix + "_admin";
            String m1 = prefix + "_m1";
            String m2 = prefix + "_m2";

            List<Aggregate> fixtures = buildComplexFixtures(prefix, adminId, m1, m2);
            try (var writer = new JdbcUnitOfWork(url, user, password, codec, cipher)) {
                seedAll(writer, fixtures);
            }

            try (var conn = DriverManager.getConnection(url, user, password);
                    var st = conn.createStatement()) {
                st.executeUpdate("DELETE FROM dashboard_order_fact");
                st.executeUpdate("DELETE FROM dashboard_payment_fact");
                st.executeUpdate("DELETE FROM dashboard_refund_fact");
                st.executeUpdate("UPDATE dashboard_rebuild_state SET ready=FALSE WHERE generation=1");
            }

            try (var reader = new JdbcUnitOfWork(url, user, password, codec, cipher);
                    var memory = new MemoryUnitOfWork()) {
                seedAll(memory, fixtures);
                var actual = dashboardService(reader, codec).dashboard(new Actor(adminId), "platform", null, "7d");
                var expected = dashboardService(memory, codec).dashboard(new Actor(adminId), "platform", null, "7d");
                assertEquals(expected, actual);
            }

            try (var conn = DriverManager.getConnection(url, user, password);
                    var st = conn.createStatement();
                    var rs = st.executeQuery("SELECT ready FROM dashboard_rebuild_state WHERE generation=1")) {
                assertTrue(rs.next() && rs.getBoolean(1),
                        "dashboard_rebuild_state.ready must flip to TRUE after backfill");
            }
        });
    }

    @Test
    void mysqlRollbackToLegacyWriterAndReupgradeRepairsDriftedFactsEvenWhenReadyTrue() throws Exception {
        withEphemeralV7Database((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            var cipher = AggregateEnvelopeCipher.fromDerivedSecret("0123456789abcdef0123456789abcdef", codec, false);
            String prefix = "rb_" + suffix;
            String adminId = prefix + "_admin";
            String m1 = prefix + "_m1";
            String m2 = prefix + "_m2";

            List<Aggregate> fixtures = buildComplexFixtures(prefix, adminId, m1, m2);
            var refundExecuting = new RefundOrder(prefix + "_r_exec", 0, "buyer-1", m1, prefix + "_o1", prefix + "_p1",
                    "as-exec", 4000L, "EXECUTING", prefix + "_ext_rexec", NOW.minusSeconds(1800), "op-1", "fin-1",
                    NOW.minusSeconds(2400), null, "BANK", "PROCESSING");

            try (var initialV8 = new JdbcUnitOfWork(url, user, password, codec, cipher)) {
                seedAll(initialV8, fixtures);
                initialV8.transact(tx -> {
                    tx.save(refundExecuting, -1);
                    return null;
                });
                initialV8.prepareCatalog();
            }

            var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 2, 15000L, "TIER", "{}", "",
                    FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
            var delivery = new Delivery(DeliveryMethod.SHIP, "回滚窗口买家", "13800000001", "杭州市萧山区", "");
            var legacyNewOrder = new TradeOrder(prefix + "_o_legacy", 0, "buyer-1", m1, "WHOLESALE", List.of(line),
                    15000L, 0L, 15000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                    RefundBudget.empty(), NOW.minusSeconds(300), NOW.plusSeconds(3600), SellerType.MERCHANT.name());
            var legacyNewPayment = new PaymentOrder(prefix + "_p_legacy", 0, "buyer-1", m1, legacyNewOrder.id(),
                    "BANK", "payee-1", 15000L, "SUCCEEDED", prefix + "_ext_pleg", NOW.minusSeconds(240), 0L);

            Instant beijingNextDay = Instant.parse("2026-06-14T16:30:00Z");
            var shippedOrder1 = new TradeOrder(prefix + "_o1", 1, "buyer-1", m1, "WHOLESALE",
                    List.of(new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 2, 10000L, "TIER", "{}", "",
                            FulfillmentMode.COMPANY_WAREHOUSE, "", "", null)),
                    10000L, 0L, 10000L,
                    new Delivery(DeliveryMethod.SHIP, "测试收货人", "13800000000", "杭州市余杭区", ""),
                    "payee-1", "ACTIVE", "PAID", Map.of("line-1", 2), Map.of(),
                    RefundBudget.empty(), beijingNextDay, beijingNextDay.plusSeconds(3600), SellerType.MERCHANT.name());
            var succeededRefund = new RefundOrder(prefix + "_r_exec", 1, "buyer-1", m1, prefix + "_o1", prefix + "_p1",
                    "as-exec", 4000L, "SUCCEEDED", prefix + "_ext_rexec", NOW.minusSeconds(1800), "op-1", "fin-1",
                    NOW.minusSeconds(2400), NOW.minusSeconds(120), "BANK", "SUCCESS");

            // Simulate rollback to pre-V7 writer: mutate aggregate_snapshot directly while ready=TRUE stays untouched.
            long legacyWriteBaseMs = System.currentTimeMillis() + 50_000L;
            try (var conn = DriverManager.getConnection(url, user, password)) {
                insertRawSnapshot(conn, codec, cipher, "TradeOrder", legacyNewOrder, legacyWriteBaseMs + 1L);
                insertRawSnapshot(conn, codec, cipher, "PaymentOrder", legacyNewPayment, legacyWriteBaseMs + 2L);
                updateRawSnapshot(conn, codec, cipher, "TradeOrder", shippedOrder1, legacyWriteBaseMs + 3L);
                updateRawSnapshot(conn, codec, cipher, "RefundOrder", succeededRefund, legacyWriteBaseMs + 4L);
                try (var st = conn.createStatement()) {
                    st.executeUpdate("INSERT INTO dashboard_order_fact"
                            + "(order_id,merchant_id,order_state,payment_state,created_at_ms,pending_shipment,"
                            + "aggregate_version,snapshot_updated_at_ms)"
                            + " VALUES('" + prefix + "_orphan','" + m1 + "','ACTIVE','PAID',1000,1,0,1000)");
                    try (var rs = st.executeQuery("SELECT ready FROM dashboard_rebuild_state WHERE generation=1")) {
                        assertTrue(rs.next() && rs.getBoolean(1), "ready must still be TRUE before re-upgrade");
                    }
                }

                DashboardProjectionRebuild.Report preCheck = DashboardProjectionRebuild.verifyOrRepair(
                        conn, false, codec, cipher);
                assertFalse(preCheck.clean());
                assertEquals(new DashboardProjectionRebuild.Report(2L, 1L, 1L, 1L), preCheck);
            }

            try (var reupgraded = new JdbcUnitOfWork(url, user, password, codec, cipher);
                    var memory = new MemoryUnitOfWork()) {
                reupgraded.prepareCatalog();

                seedAll(memory, fixtures);
                memory.transact(tx -> {
                    tx.save(refundExecuting, -1);
                    tx.save(legacyNewOrder, -1);
                    tx.save(legacyNewPayment, -1);
                    tx.save(shippedOrder1, 0L);
                    tx.save(succeededRefund, 0L);
                    return null;
                });

                try (var conn = DriverManager.getConnection(url, user, password)) {
                    assertEquals(
                            new DashboardProjectionRebuild.Report(0L, 0L, 0L, 0L),
                            DashboardProjectionRebuild.verifyOrRepair(conn, false, codec, cipher));
                }

                var mysqlDash = dashboardService(reupgraded, codec);
                var oracleDash = dashboardService(memory, codec);
                for (String window : List.of("24h", "7d", "30d", "all")) {
                    assertEquals(
                            oracleDash.dashboard(new Actor(adminId), "platform", null, window),
                            mysqlDash.dashboard(new Actor(adminId), "platform", null, window),
                            "Platform mismatch after rollback recovery on window=" + window);
                    assertEquals(
                            oracleDash.dashboard(new Actor(adminId), "merchant", m1, window),
                            mysqlDash.dashboard(new Actor(adminId), "merchant", m1, window),
                            "Merchant m1 mismatch after rollback recovery on window=" + window);
                    assertEquals(
                            oracleDash.dashboard(new Actor(adminId), "merchant", m2, window),
                            mysqlDash.dashboard(new Actor(adminId), "merchant", m2, window),
                            "Merchant m2 mismatch after rollback recovery on window=" + window);
                }

                // o1 was shipped (1 -> 0), legacyNewOrder is active & unshipped (0 -> 1): exact net pending = 1.
                var m1All = mysqlDash.dashboard(new Actor(adminId), "merchant", m1, "all");
                assertEquals(1L, m1All.get("pendingShipments"));
            }
        });
    }

    @Test
    void mysqlAccidentalMixedVersionWriteTriggersWatermarkFallbackAndNeverReturnsStaleGmv() throws Exception {
        withEphemeralV7Database((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            var cipher = AggregateEnvelopeCipher.fromDerivedSecret("0123456789abcdef0123456789abcdef", codec, false);
            String prefix = "mv_" + suffix;
            String adminId = prefix + "_admin";
            String m1 = prefix + "_m1";
            String m2 = prefix + "_m2";

            List<Aggregate> fixtures = buildComplexFixtures(prefix, adminId, m1, m2);
            try (var liveMysql = new JdbcUnitOfWork(url, user, password, codec, cipher);
                    var memory = new MemoryUnitOfWork()) {
                seedAll(liveMysql, fixtures);
                seedAll(memory, fixtures);
                liveMysql.prepareCatalog();

                var mysqlDash = dashboardService(liveMysql, codec);
                var oracleDash = dashboardService(memory, codec);
                assertEquals(10000L,
                        mysqlDash.dashboard(new Actor(adminId), "platform", null, "7d").get("paidGmvCents"));

                var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 1, 25000L, "TIER", "{}", "",
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
                var delivery = new Delivery(DeliveryMethod.SHIP, "混跑买家", "13800000002", "杭州市滨江区", "");
                var mixedOrder = new TradeOrder(prefix + "_o_mix", 0, "buyer-1", m1, "WHOLESALE", List.of(line),
                        25000L, 0L, 25000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                        RefundBudget.empty(), NOW.minusSeconds(180), NOW.plusSeconds(3600), SellerType.MERCHANT.name());
                var mixedPayment = new PaymentOrder(prefix + "_p_mix", 0, "buyer-1", m1, mixedOrder.id(), "BANK",
                        "payee-1", 25000L, "SUCCEEDED", prefix + "_ext_pmix", NOW.minusSeconds(120), 0L);

                // Simulate an unupgraded old binary concurrently writing directly to aggregate_snapshot.
                long mixedTs = System.currentTimeMillis() + 60_000L;
                try (var conn = DriverManager.getConnection(url, user, password)) {
                    insertRawSnapshot(conn, codec, cipher, "TradeOrder", mixedOrder, mixedTs);
                    insertRawSnapshot(conn, codec, cipher, "PaymentOrder", mixedPayment, mixedTs + 1L);
                }
                memory.transact(tx -> {
                    tx.save(mixedOrder, -1);
                    tx.save(mixedPayment, -1);
                    return null;
                });

                // First read on the already-ready live JdbcUnitOfWork must immediately trip watermark fallback!
                var immediatePlatform7d = mysqlDash.dashboard(new Actor(adminId), "platform", null, "7d");
                var expectedPlatform7d = oracleDash.dashboard(new Actor(adminId), "platform", null, "7d");
                assertEquals(35000L, immediatePlatform7d.get("paidGmvCents"));
                assertEquals(expectedPlatform7d, immediatePlatform7d);

                // Prove the first read-only call bypassed stale dashboard_order_fact via watermark fallback.
                try (var conn = DriverManager.getConnection(url, user, password);
                        var ps = conn.prepareStatement(
                                "SELECT COUNT(*) FROM dashboard_order_fact WHERE order_id=?")) {
                    ps.setString(1, mixedOrder.id());
                    try (var rs = ps.executeQuery()) {
                        assertTrue(rs.next());
                        assertEquals(0L, rs.getLong(1),
                                "Read-only fallback must serve fresh GMV before fact table repair runs");
                    }
                }

                // Watermark mismatch invalidated dashboardReady=false; prepareCatalog() heals the exact delta.
                liveMysql.prepareCatalog();
                try (var conn = DriverManager.getConnection(url, user, password)) {
                    assertTrue(DashboardProjectionRebuild.verifyOrRepair(conn, false, codec, cipher).clean());
                    try (var ps = conn.prepareStatement(
                            "SELECT COUNT(*) FROM dashboard_order_fact WHERE order_id=?")) {
                        ps.setString(1, mixedOrder.id());
                        try (var rs = ps.executeQuery()) {
                            assertTrue(rs.next());
                            assertEquals(1L, rs.getLong(1), "Subsequent prepareCatalog() must heal missing fact row");
                        }
                    }
                }

                for (String window : List.of("24h", "7d", "30d", "all")) {
                    assertEquals(
                            oracleDash.dashboard(new Actor(adminId), "platform", null, window),
                            mysqlDash.dashboard(new Actor(adminId), "platform", null, window));
                    assertEquals(
                            oracleDash.dashboard(new Actor(adminId), "merchant", m1, window),
                            mysqlDash.dashboard(new Actor(adminId), "merchant", m1, window));
                }
            }
        });
    }

    @Test
    void mysqlAcceptedPaymentsByDayExplainLocksPaymentDrivingTableBeforeAnalyze() throws Exception {
        withEphemeralV7Database((url, user, password, suffix) -> {
            var codec = new RecordJsonCodec();
            var cipher = AggregateEnvelopeCipher.fromDerivedSecret("0123456789abcdef0123456789abcdef", codec, false);
            String prefix = "exp_" + suffix;
            String adminId = prefix + "_admin";
            String m1 = prefix + "_m1";
            String m2 = prefix + "_m2";

            try (var mysql = new JdbcUnitOfWork(url, user, password, codec, cipher)) {
                List<Aggregate> fixtures = new ArrayList<>(buildComplexFixtures(prefix, adminId, m1, m2));
                var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 1, 10000L, "TIER", "{}", "",
                        FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
                var delivery = new Delivery(DeliveryMethod.SHIP, "EXPLAIN验证收货人", "13800000003", "杭州市余杭区", "");
                for (int i = 0; i < 60; i++) {
                    String merchant = i < 40 ? m1 : m2;
                    String payee = i < 40 ? "payee-1" : "payee-2";
                    Instant created = NOW.minusSeconds((long) (i % 30) * 86400L);
                    String oid = prefix + "_bulk_o_" + i;
                    fixtures.add(new TradeOrder(oid, 0, "buyer-1", merchant, "WHOLESALE", List.of(line),
                            10000L, 0L, 10000L, delivery, payee, "ACTIVE", "PAID", Map.of(), Map.of(),
                            RefundBudget.empty(), created, created.plusSeconds(3600), SellerType.MERCHANT.name()));
                    fixtures.add(new PaymentOrder(prefix + "_bulk_p_" + i, 0, "buyer-1", merchant, oid,
                            "BANK", payee, 10000L, "SUCCEEDED", prefix + "_bulk_ext_" + i, created, 0L));
                }
                seedAll(mysql, fixtures);
            }

            // Verify EXPLAIN immediately after fresh V9 migration + bulk seed, BEFORE any ANALYZE TABLE.
            verifyAcceptedPaymentsExplainPlans(url, user, password, codec, cipher, NOW, adminId, m1);
        });
    }

    static void verifyAcceptedPaymentsExplainPlans(
            String jdbcUrl,
            String user,
            String password,
            RecordJsonCodec codec,
            AggregateEnvelopeCipher cipher,
            Instant now,
            String adminId,
            String merchantId)
            throws Exception {
        var captured = Collections.synchronizedList(new ArrayList<CapturedQuery>());
        CapturedQuery platform7d;
        CapturedQuery platformAll;
        CapturedQuery merchant7d;

        try (var capturingUow = new JdbcUnitOfWork(
                () -> captureAcceptedPaymentQueries(DriverManager.getConnection(jdbcUrl, user, password), captured),
                codec,
                cipher,
                null)) {
            var dash = dashboardService(capturingUow, codec, now);

            captured.clear();
            var p7d = dash.dashboard(new Actor(adminId), "platform", null, "7d");
            assertTrue(((Number) p7d.get("paidOrders")).longValue() > 0L, "platform 7d must match paid orders");
            assertEquals(1, captured.size(), "platform 7d must execute executeAcceptedPaymentsByDay via projection");
            platform7d = captured.get(0);

            captured.clear();
            var pAll = dash.dashboard(new Actor(adminId), "platform", null, "all");
            assertTrue(((Number) pAll.get("paidOrders")).longValue() > 0L, "platform all must match paid orders");
            assertEquals(1, captured.size(), "platform all must execute executeAcceptedPaymentsByDay via projection");
            platformAll = captured.get(0);

            captured.clear();
            var m7d = dash.dashboard(new Actor(adminId), "merchant", merchantId, "7d");
            assertTrue(((Number) m7d.get("paidOrders")).longValue() > 0L, "merchant 7d must match paid orders");
            assertEquals(1, captured.size(), "merchant 7d must execute executeAcceptedPaymentsByDay via projection");
            merchant7d = captured.get(0);
        }

        try (var conn = DriverManager.getConnection(jdbcUrl, user, password)) {
            assertExplainDrivesFromPayment(conn, "platform-7d (hinted)", platform7d,
                    "ix_dash_pay_state_paid_cov", "ix_dash_order_paid_join");
            assertExplainDrivesFromPayment(conn, "platform-all (hinted)", platformAll,
                    "ix_dash_pay_state_paid_cov", "ix_dash_order_paid_join");
            assertExplainDrivesFromPayment(conn, "merchant-7d (hinted)", merchant7d,
                    "ix_dash_pay_merch_state_paid_cov", "ix_dash_order_paid_join");

            assertExplainDrivesFromPayment(conn, "platform-7d (unhinted fallback)", stripForceIndex(platform7d),
                    null, null);
            assertExplainDrivesFromPayment(conn, "platform-all (unhinted fallback)", stripForceIndex(platformAll),
                    null, null);
            assertExplainDrivesFromPayment(conn, "merchant-7d (unhinted fallback)", stripForceIndex(merchant7d),
                    null, null);
        }
    }

    private static CapturedQuery stripForceIndex(CapturedQuery query) {
        return new CapturedQuery(query.sql().replaceAll(" FORCE INDEX \\([^)]+\\)", ""), query.params());
    }

    private static void assertExplainDrivesFromPayment(
            Connection conn,
            String label,
            CapturedQuery query,
            String expectedPayKey,
            String expectedOrderKey)
            throws SQLException {
        assertTrue(query.sql().contains("STRAIGHT_JOIN dashboard_order_fact o"),
                label + " must lock join order via STRAIGHT_JOIN: " + query.sql());
        assertFalse(query.sql().contains("INNER JOIN"),
                label + " must not emit INNER JOIN: " + query.sql());
        List<ExplainRow> plan = explainQuery(conn, query.sql(), query.params());
        assertEquals(2, plan.size(), label + " expected 2 EXPLAIN rows (p -> o), got: " + plan);
        ExplainRow first = plan.get(0);
        ExplainRow second = plan.get(1);
        assertEquals("p", first.table(),
                label + " driving table MUST be p (never o), EXPLAIN=" + plan);
        assertEquals("o", second.table(),
                label + " joined table MUST be o, EXPLAIN=" + plan);
        assertTrue("ref".equals(second.accessType()) || "eq_ref".equals(second.accessType()),
                label + " joined table o must use ref/eq_ref (not ALL/index full scan), EXPLAIN=" + plan);
        if (expectedPayKey != null) {
            assertEquals(expectedPayKey, first.key(),
                    label + " driving table p must use expected covering index, EXPLAIN=" + plan);
        }
        if (expectedOrderKey != null) {
            assertEquals(expectedOrderKey, second.key(),
                    label + " joined table o must use expected covering join index, EXPLAIN=" + plan);
        }
    }

    private static List<ExplainRow> explainQuery(Connection conn, String sql, List<Object> params)
            throws SQLException {
        var rows = new ArrayList<ExplainRow>();
        try (PreparedStatement ps = conn.prepareStatement("EXPLAIN " + sql)) {
            for (int i = 0; i < params.size(); i++) {
                Object value = params.get(i);
                if (value instanceof String s) {
                    ps.setString(i + 1, s);
                } else if (value instanceof Long l) {
                    ps.setLong(i + 1, l);
                } else {
                    ps.setObject(i + 1, value);
                }
            }
            try (var rs = ps.executeQuery()) {
                while (rs.next()) {
                    rows.add(new ExplainRow(
                            rs.getString("table"),
                            rs.getString("type"),
                            rs.getString("key"),
                            rs.getString("Extra")));
                }
            }
        }
        return List.copyOf(rows);
    }

    private static Connection captureAcceptedPaymentQueries(
            Connection delegate, List<CapturedQuery> captured) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    Object result;
                    try {
                        result = method.invoke(delegate, args);
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                    if ("prepareStatement".equals(method.getName())
                            && args != null && args.length >= 1
                            && args[0] instanceof String sql
                            && sql.startsWith("SELECT p.paid_day,COUNT(*),COALESCE(SUM(p.amount_cents),0)")) {
                        return capturePreparedStatement((PreparedStatement) result, sql, captured);
                    }
                    return result;
                });
    }

    private static PreparedStatement capturePreparedStatement(
            PreparedStatement delegate, String sql, List<CapturedQuery> captured) {
        var params = new TreeMap<Integer, Object>();
        return (PreparedStatement) Proxy.newProxyInstance(
                PreparedStatement.class.getClassLoader(),
                new Class<?>[]{PreparedStatement.class},
                (proxy, method, args) -> {
                    String name = method.getName();
                    if (("setString".equals(name) || "setLong".equals(name)
                            || "setInt".equals(name) || "setObject".equals(name))
                            && args != null && args.length >= 2 && args[0] instanceof Integer idx) {
                        params.put(idx, args[1]);
                    } else if ("executeQuery".equals(name)) {
                        captured.add(new CapturedQuery(
                                sql, Collections.unmodifiableList(new ArrayList<>(params.values()))));
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException e) {
                        throw e.getTargetException();
                    }
                });
    }

    private static void insertRawSnapshot(
            Connection conn,
            RecordJsonCodec codec,
            AggregateEnvelopeCipher cipher,
            String aggregateType,
            Aggregate aggregate,
            long updatedAtMs)
            throws Exception {
        String encoded = cipher.encrypt(aggregateType, aggregate.id(), codec.encode(aggregate));
        try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO aggregate_snapshot"
                        + "(aggregate_type,aggregate_id,owner_id,merchant_id,aggregate_state,version,"
                        + "payload,payload_schema_version,updated_at_ms)"
                        + " VALUES(?,?,?,?,?,?,?,1,?)")) {
            ps.setString(1, aggregateType);
            ps.setString(2, aggregate.id());
            ps.setString(3, aggregate.ownerId());
            ps.setString(4, aggregate.merchantId());
            ps.setString(5, aggregate.state());
            ps.setLong(6, aggregate.version());
            ps.setString(7, encoded);
            ps.setLong(8, updatedAtMs);
            assertEquals(1, ps.executeUpdate());
        }
    }

    private static void updateRawSnapshot(
            Connection conn,
            RecordJsonCodec codec,
            AggregateEnvelopeCipher cipher,
            String aggregateType,
            Aggregate aggregate,
            long updatedAtMs)
            throws Exception {
        String encoded = cipher.encrypt(aggregateType, aggregate.id(), codec.encode(aggregate));
        try (PreparedStatement ps = conn.prepareStatement(
                "UPDATE aggregate_snapshot"
                        + " SET owner_id=?,merchant_id=?,aggregate_state=?,version=?,payload=?,updated_at_ms=?"
                        + " WHERE aggregate_type=? AND aggregate_id=?")) {
            ps.setString(1, aggregate.ownerId());
            ps.setString(2, aggregate.merchantId());
            ps.setString(3, aggregate.state());
            ps.setLong(4, aggregate.version());
            ps.setString(5, encoded);
            ps.setLong(6, updatedAtMs);
            ps.setString(7, aggregateType);
            ps.setString(8, aggregate.id());
            assertEquals(1, ps.executeUpdate());
        }
    }

    private static void withEphemeralV7Database(EphemeralDbAction action) throws Exception {
        var env = System.getenv();
        String baseUrl = requireTestDatabaseUrl(env);
        Class.forName("com.mysql.cj.jdbc.Driver");
        Matcher matcher = JDBC_DB_PATTERN.matcher(baseUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseUrl);
        String prefixUrl = matcher.group(1);
        String querySuffix = matcher.group(3) == null ? "" : matcher.group(3);
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String ephemeralDb = "yifulu_dash_proj_" + suffix + "_test";
        String ephemeralUrl = prefixUrl + ephemeralDb + querySuffix;
        String user = env.get("MYSQL_TEST_USER");
        String password = env.get("MYSQL_TEST_PASSWORD");

        try (var admin = DriverManager.getConnection(baseUrl, user, password)) {
            try (var st = admin.createStatement()) {
                st.execute("DROP DATABASE IF EXISTS `" + ephemeralDb + "`");
                st.execute("CREATE DATABASE `" + ephemeralDb
                        + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci");
            }
            try {
                try (var initPool = pool(ephemeralUrl, user, password)) {
                    MarketFlywayMigrator.migrate(initPool, DiagnosticLogPort.NOOP, "classpath:db/migration");
                }
                action.run(ephemeralUrl, user, password, suffix);
            } finally {
                try (var st = admin.createStatement()) {
                    st.execute("DROP DATABASE IF EXISTS `" + ephemeralDb + "`");
                }
            }
        }
    }

    private static HikariDataSource pool(String jdbcUrl, String user, String password) {
        var config = new HikariConfig();
        config.setJdbcUrl(jdbcUrl);
        config.setUsername(user);
        config.setPassword(password);
        config.setMaximumPoolSize(2);
        return new HikariDataSource(config);
    }

    private static List<Aggregate> buildComplexFixtures(String prefix, String adminId, String m1, String m2) {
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
        return dashboardService(uow, codec, NOW);
    }

    private static DashboardQueryService dashboardService(UnitOfWork uow, RecordJsonCodec codec, Instant now) {
        var support = new CaseSupport(
                uow,
                codec,
                new SecurityAdapter("0123456789abcdef0123456789abcdef"),
                Clock.fixed(now, ZoneOffset.UTC),
                Settings.local());
        return new DashboardQueryService(support);
    }

    private static String requireTestDatabaseUrl(Map<String, String> env) {
        String url = env.get("MYSQL_TEST_URL");
        Assumptions.assumeTrue(
                "true".equals(env.get("ALLOW_TEST_DATABASE")) && url != null
                        && url.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"),
                "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL to a dedicated *_test database");
        return url;
    }
}
