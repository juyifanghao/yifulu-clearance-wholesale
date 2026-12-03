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
import com.yifulu.market.infrastructure.persistence.JdbcUnitOfWork;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.DriverManager;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 真实 MySQL V7 无 PII 经营看板事实投影端到端验证（独立临时库 + Flyway V1..V7，测完自动 DROP）：
 * <ol>
 *   <li>与内存快照权威基准（Memory Oracle）逐字段完全等价（含迟到款、跨窗口负净收、待发阻塞、北京时间跨日、多商家隔离）；</li>
 *   <li>存量 V6→V7 升级时自动一次性回填（dashboard_rebuild_state.ready FALSE→TRUE）。</li>
 * </ol>
 */
class DashboardProjectionMySqlIT {
    private static final Instant NOW = Instant.parse("2026-06-15T10:00:00Z");
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");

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
        var support = new CaseSupport(
                uow,
                codec,
                new SecurityAdapter("0123456789abcdef0123456789abcdef"),
                Clock.fixed(NOW, ZoneOffset.UTC),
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
