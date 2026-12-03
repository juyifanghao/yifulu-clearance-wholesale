package com.yifulu.market;

import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.DashboardQueryService;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.domain.identity.model.aggregate.RoleBinding;
import com.yifulu.market.domain.identity.model.aggregate.RoleDefinition;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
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
import com.yifulu.market.infrastructure.security.AggregateEnvelopeCipher;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * 真实 MySQL + PII 信封加密开启态下的经营看板基准探针（仅在显式配置 *_test 数据库时运行）。
 * 用于用实测耗时评估当前体量是否达到需要独立财务统计投影表（V6）的拐点。
 */
class DashboardQueryBenchmarkMySqlIT {

    @Test
    void benchmarkEncryptedDashboardLatencyOnDedicatedTestDatabase() throws Exception {
        var env = System.getenv();
        String url = env.get("MYSQL_TEST_URL");
        Assumptions.assumeTrue(
                "true".equals(env.get("ALLOW_TEST_DATABASE")) && url != null
                        && url.matches("jdbc:mysql://[^/]+/[^?]*_test(?:\\?.*)?"),
                "Set ALLOW_TEST_DATABASE=true and MYSQL_TEST_URL to a dedicated *_test database");
        int sampleOrders = Integer.parseInt(env.getOrDefault("DASHBOARD_BENCHMARK_ORDERS", "1000"));
        Class.forName("com.mysql.cj.jdbc.Driver");

        var codec = new RecordJsonCodec();
        var cipher = AggregateEnvelopeCipher.fromDerivedSecret("0123456789abcdef0123456789abcdef", codec, false);
        Instant now = Instant.parse("2026-06-15T10:00:00Z");
        String prefix = "bench_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        String adminId = prefix + "_admin";

        try (var db = new JdbcUnitOfWork(
                url, env.get("MYSQL_TEST_USER"), env.get("MYSQL_TEST_PASSWORD"), codec, cipher)) {
            db.transact(tx -> {
                tx.save(new UserAccount(adminId, 0, adminId, "hash", "", Set.of("STAFF"), true), -1);
                tx.save(new RoleDefinition(prefix + "_role", 0, "PLATFORM", "", "BENCH_FIN", "Bench Finance",
                        Set.of("platform.order.read", "platform.reconciliation.read", "platform.payment.verify",
                                "platform.merchant.review", "platform.aftersales.decide"),
                        true), -1);
                tx.save(new RoleBinding(prefix + "_bind", 0, adminId, "PLATFORM", "",
                        prefix + "_role", true), -1);
                return null;
            });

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
                        tx.save(new TradeOrder(oid, 0, "buyer-1", prefix + "_m", "WHOLESALE", List.of(line),
                                10000L, 0L, 10000L, delivery, "payee-1", "ACTIVE", "PAID", Map.of(), Map.of(),
                                RefundBudget.empty(), created, created.plusSeconds(3600), SellerType.MERCHANT.name()),
                                -1);
                        tx.save(new PaymentOrder(prefix + "_pay_" + i, 0, "buyer-1", prefix + "_m", oid, "BANK",
                                "payee-1", 10000L, "SUCCEEDED", prefix + "_ext_" + i, created, 0L), -1);
                    }
                    return null;
                });
            }

            var support = new CaseSupport(
                    db,
                    new RecordJsonCodec(),
                    new SecurityAdapter("0123456789abcdef0123456789abcdef"),
                    Clock.fixed(now, ZoneOffset.UTC),
                    Settings.local());
            var service = new DashboardQueryService(support);
            long t0 = System.nanoTime();
            Map<String, Object> result = service.dashboard(new Actor(adminId), "platform", null, "7d");
            long elapsedMs = (System.nanoTime() - t0) / 1_000_000L;
            System.out.printf("[DashboardQueryBenchmarkMySqlIT] orders=%d encrypted=true elapsedMs=%d paidOrders=%s%n",
                    sampleOrders, elapsedMs, result.get("paidOrders"));
            assertEquals("platform", result.get("scope"));
        }
    }
}
