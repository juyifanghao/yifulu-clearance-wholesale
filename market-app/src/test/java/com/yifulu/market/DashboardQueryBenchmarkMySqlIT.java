package com.yifulu.market;

import com.yifulu.market.app.spring.MarketFlywayMigrator;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.DashboardQueryService;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.invoice.model.valobj.TaxInvoiceDocument;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.aggregate.Reconciliation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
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
 * 真实 MySQL + PII 信封加密开启态下的经营看板全权限基准探针（覆盖 #304 代表性挂牌、清仓批次、库存、对账单与红冲发票）。
 * 使用独立临时数据库并执行 Flyway V1..V9 迁移，测完自动 DROP，绝不污染共享测试库或引发密钥混用。
 */
class DashboardQueryBenchmarkMySqlIT {
    private static final Pattern JDBC_DB_PATTERN = Pattern.compile("^(jdbc:mysql://[^/]+/)([^?]+)(\\?.*)?$");

    @Test
    void benchmarkEncryptedDashboardLatencyOnDedicatedTestDatabase() throws Exception {
        var env = System.getenv();
        String baseUrl = env.get("MYSQL_TEST_URL");
        Assumptions.assumeTrue(
                "true".equals(env.get("ALLOW_TEST_DATABASE")) && baseUrl != null
                        && baseUrl.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"),
                "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL to a dedicated *_test database");
        int sampleOrders = Integer.parseInt(env.getOrDefault("DASHBOARD_BENCHMARK_ORDERS", "1000"));
        int sampleListings = Integer.parseInt(env.getOrDefault("DASHBOARD_BENCHMARK_LISTINGS", "400"));
        int sampleReconciliations = Integer.parseInt(env.getOrDefault("DASHBOARD_BENCHMARK_RECONCILIATIONS", "200"));
        int sampleRedFlushes = Integer.parseInt(env.getOrDefault("DASHBOARD_BENCHMARK_RED_FLUSHES", "50"));
        Class.forName("com.mysql.cj.jdbc.Driver");

        Matcher matcher = JDBC_DB_PATTERN.matcher(baseUrl);
        assertTrue(matcher.matches(), "Unexpected JDBC URL shape: " + baseUrl);
        String prefixUrl = matcher.group(1);
        String querySuffix = matcher.group(3) == null ? "" : matcher.group(3);
        String suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String ephemeralDb = "yifulu_dash_bench_" + suffix + "_test";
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
                var codec = new RecordJsonCodec();
                var cipher = AggregateEnvelopeCipher.fromDerivedSecret(
                        "0123456789abcdef0123456789abcdef", codec, false);
                Instant now = Instant.parse("2026-06-15T10:00:00Z");
                String prefix = "bench_" + suffix;
                String adminId = prefix + "_admin";
                String merchantId = prefix + "_m";

                try (var db = new JdbcUnitOfWork(ephemeralUrl, user, password, codec, cipher)) {
                    seedAuthAndMerchant(db, prefix, adminId, merchantId);
                    seedCatalogAndInventory(db, prefix, merchantId, now, sampleListings);
                    seedOrdersPaymentsAndInvoices(db, prefix, merchantId, now, sampleOrders, sampleRedFlushes);
                    seedReconciliations(db, prefix, adminId, merchantId, now, sampleReconciliations);

                    // Verify real MySQL EXPLAIN before warm-up and before any ANALYZE TABLE.
                    DashboardProjectionMySqlIT.verifyAcceptedPaymentsExplainPlans(
                            ephemeralUrl, user, password, codec, cipher, now, adminId, merchantId);

                    var support = new CaseSupport(
                            db,
                            codec,
                            new SecurityAdapter("0123456789abcdef0123456789abcdef"),
                            Clock.fixed(now, ZoneOffset.UTC),
                            Settings.local());
                    var service = new DashboardQueryService(support);
                    // Warm up connection pool and projection readiness checks.
                    service.dashboard(new Actor(adminId), "platform", null, "7d");

                    long t0 = System.nanoTime();
                    Map<String, Object> platform7d = service.dashboard(new Actor(adminId), "platform", null, "7d");
                    long platform7dMs = (System.nanoTime() - t0) / 1_000_000L;

                    long t1 = System.nanoTime();
                    Map<String, Object> platformAll = service.dashboard(new Actor(adminId), "platform", null, "all");
                    long platformAllMs = (System.nanoTime() - t1) / 1_000_000L;

                    long t2 = System.nanoTime();
                    Map<String, Object> merchant7d = service.dashboard(
                            new Actor(adminId), "merchant", merchantId, "7d");
                    long merchant7dMs = (System.nanoTime() - t2) / 1_000_000L;

                    System.out.printf(
                            "[DashboardQueryBenchmarkMySqlIT] orders=%d listings=%d recons=%d redFlushes=%d"
                                    + " platform7dMs=%d platformAllMs=%d merchant7dMs=%d%n",
                            sampleOrders, sampleListings, sampleReconciliations, sampleRedFlushes,
                            platform7dMs, platformAllMs, merchant7dMs);
                    assertEquals("platform", platform7d.get("scope"));
                    assertEquals(0L, platform7d.get("reconciliationMismatches"));
                    assertEquals((long) sampleOrders, platformAll.get("paidOrders"));
                    assertTrue(((Number) platform7d.get("publishedWholesaleListings")).longValue() > 0L);
                    assertTrue(((Number) merchant7d.get("lowStockItems")).longValue() > 0L);
                }
            } finally {
                try (var st = admin.createStatement()) {
                    st.execute("DROP DATABASE IF EXISTS `" + ephemeralDb + "`");
                }
            }
        }
    }

    private static void seedAuthAndMerchant(
            JdbcUnitOfWork db, String prefix, String adminId, String merchantId) {
        db.transact(tx -> {
            tx.save(new UserAccount(adminId, 0, adminId, "hash", "", Set.of("STAFF"), true), -1);
            tx.save(new Merchant(merchantId, 0, adminId, "基准商家", "LIC-BENCH", Set.of("hardware"),
                    Map.of(adminId, Set.of("OWNER")), "ACTIVE", "", "payee-1", false, SellerType.MERCHANT), -1);
            tx.save(new RoleDefinition(prefix + "_role", 0, "PLATFORM", "", "BENCH_ALL", "Bench Platform",
                    Set.of("platform.order.read", "platform.reconciliation.read",
                            "platform.payment.verify", "platform.merchant.review",
                            "platform.catalog.manage", "platform.aftersales.decide"),
                    true), -1);
            tx.save(new RoleBinding(prefix + "_bind", 0, adminId, "PLATFORM", "",
                    prefix + "_role", true), -1);
            tx.save(new RoleDefinition(prefix + "_mrole", 0, "MERCHANT", merchantId, "BENCH_M", "Bench Merchant",
                    Set.of("merchant.order.read", "merchant.order.ship", "merchant.inventory.read",
                            "merchant.aftersales.read", "merchant.quote.read"),
                    true), -1);
            tx.save(new RoleBinding(prefix + "_mbind", 0, adminId, "MERCHANT", merchantId,
                    prefix + "_mrole", true), -1);
            return null;
        });
    }

    private static void seedCatalogAndInventory(
            JdbcUnitOfWork db, String prefix, String merchantId, Instant now, int sampleListings) {
        var disclosure = new Disclosure("NEW_OVERSTOCK", "轻微包装压痕", 2025, "杭州仓",
                List.of("https://img.example.com/lot.jpg"), "仓库交接", "按披露验收", "v1");
        for (int start = 0; start < sampleListings; start += 100) {
            int batchStart = start;
            int batchEnd = Math.min(start + 100, sampleListings);
            db.transact(tx -> {
                for (int i = batchStart; i < batchEnd; i++) {
                    String stockId = prefix + "_stk_" + i;
                    int onHand = (i % 5 == 0) ? 3 : 20;
                    boolean clearance = (i % 4 == 0);
                    tx.save(new InventoryItem(stockId, 0, merchantId, onHand, 0, 0, !clearance), -1);
                    if (clearance) {
                        String lotId = prefix + "_lot_" + i;
                        Instant expiresAt = (i % 8 == 0) ? now.minusSeconds(3600) : now.plusSeconds(86400L * 7);
                        tx.save(new ClearanceLot(lotId, 0, merchantId, "清仓批次-" + i, "hardware", "PIECE",
                                List.of(new ClearanceLot.AssetLine("A-" + i, "轴承组件", onHand, "件")),
                                8000L, false, disclosure, Set.of(DeliveryMethod.SHIP), 0L, expiresAt), -1);
                        tx.save(new Listing(prefix + "_lst_" + i, 0, merchantId, "CLEARANCE", lotId, 0L,
                                "PUBLISHED", "ok", now.minusSeconds(7200), stockId), -1);
                    } else {
                        String offerId = prefix + "_off_" + i;
                        tx.save(new WholesaleOffer(offerId, 0, merchantId, "SPU-" + (i / 4), "SKU-" + i,
                                "批发标准件-" + i, "hardware", "件", 1, 1,
                                List.of(new WholesaleOffer.Tier(1, 10000L)), "",
                                Set.of(DeliveryMethod.SHIP), 0L, "规格说明",
                                List.of("https://img.example.com/sku.jpg")), -1);
                        String state = (i % 10 == 0) ? "PENDING_REVIEW" : "PUBLISHED";
                        tx.save(new Listing(prefix + "_lst_" + i, 0, merchantId, "WHOLESALE", offerId, 0L,
                                state, state.equals("PUBLISHED") ? "ok" : "",
                                state.equals("PUBLISHED") ? now.minusSeconds(7200) : null, stockId), -1);
                    }
                }
                return null;
            });
        }
    }

    private static void seedOrdersPaymentsAndInvoices(
            JdbcUnitOfWork db,
            String prefix,
            String merchantId,
            Instant now,
            int sampleOrders,
            int sampleRedFlushes) {
        var line = new OrderLine("line-1", "lst-1", "stk-1", 0L, "五金配件", 1, 10000L, "TIER", "{}", "",
                FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
        var delivery = new Delivery(DeliveryMethod.SHIP, "压测收货人", "13800000000", "杭州市余杭区", "");
        for (int start = 0; start < sampleOrders; start += 100) {
            int batchStart = start;
            int batchEnd = Math.min(start + 100, sampleOrders);
            db.transact(tx -> {
                for (int i = batchStart; i < batchEnd; i++) {
                    String oid = prefix + "_ord_" + i;
                    Instant created = now.minusSeconds((long) (i % 60) * 86400L);
                    tx.save(new TradeOrder(oid, 0, "buyer-1", merchantId, "WHOLESALE", List.of(line),
                            10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                            RefundBudget.empty(), created, created.plusSeconds(3600),
                            SellerType.MERCHANT.name()), -1);
                    tx.save(new PaymentOrder(prefix + "_pay_" + i, 0, "buyer-1", merchantId, oid,
                            "BANK", "payee-1", 10000L, "SUCCEEDED", prefix + "_ext_" + i, created, 0L), -1);
                    if (i % 20 == 0) {
                        tx.save(new RefundOrder(prefix + "_ref_" + i, 0, "buyer-1", merchantId, oid,
                                prefix + "_pay_" + i, "as-" + i, 2000L, "SUCCEEDED", prefix + "_rext_" + i,
                                created.plusSeconds(600), "op-1", "fin-1", created.plusSeconds(300),
                                created.plusSeconds(600), "BANK", "SUCCESS"), -1);
                    }
                    if (i < sampleRedFlushes) {
                        var verifiedDoc = new TaxInvoiceDocument(
                                "RED-" + i, "BLUE-" + i, "ev-red-" + i, 10000L, "fin-1", created, "fin-1", created);
                        tx.save(new InvoiceRequest(prefix + "_inv_" + i, 0, "buyer-1", merchantId, oid, 10000L,
                                "NORMAL", "ENTERPRISE", "测试企业", "91330100MA00000000", "a@b.com", "", "", "", "",
                                "RED_FLUSHED", "BLUE-" + i, "ev-b-" + i, "fin-1", created, "", "退款红冲",
                                "RED-" + i, "ev-red-" + i, "fin-1", created, created, created,
                                List.of(verifiedDoc), true), -1);
                    }
                }
                return null;
            });
        }
    }

    private static void seedReconciliations(
            JdbcUnitOfWork db,
            String prefix,
            String adminId,
            String merchantId,
            Instant now,
            int sampleReconciliations) {
        for (int start = 0; start < sampleReconciliations; start += 100) {
            int batchStart = start;
            int batchEnd = Math.min(start + 100, sampleReconciliations);
            db.transact(tx -> {
                for (int i = batchStart; i < batchEnd; i++) {
                    Instant pEnd = now.minusSeconds((long) i * 3600L);
                    Instant pStart = pEnd.minusSeconds(3600L);
                    tx.save(new Reconciliation(prefix + "_rec_" + i, 0, adminId, merchantId, pEnd,
                            "stmt-" + i, List.of(), 5, pStart, pEnd, "BANK", "payee-1", 5, 0, "MATCHED"), -1);
                }
                return null;
            });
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
}
