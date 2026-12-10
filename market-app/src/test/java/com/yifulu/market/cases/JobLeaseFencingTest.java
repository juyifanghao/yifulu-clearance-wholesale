package com.yifulu.market.cases;

import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.JobLeaseCoordinator;
import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.cases.shared.Settings;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * P0-3 专项回归测试：验证分布式租约续租失锁（{@code renewIfOwned == false}）时的强制围栏中断：
 * <ol>
 *   <li>{@link JobLeaseCoordinator} 在 {@code renewIfDue} 检测到失锁后立即抛出 {@link LeaseLostException}，
 *       后续待处理条目执行次数严格为 0，且原实例绝不释放或破坏新持有者的租约；</li>
 *   <li>{@link ReliabilityJobs#dispatch()} 捕获 {@link LeaseLostException} 后仅记录清晰告警日志、
 *       立即中止本批次剩余 Outbox 事件投递，不吞异常继续迭代、不把剩余事件误标为失败、不破坏新持有者的租约。</li>
 * </ol>
 */
class JobLeaseFencingTest {
    private static final String TEST_PICKUP_SECRET = "p0-lease-fencing-test-pickup-secret-0123456789ab";

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current = new AtomicReference<>(
                Instant.parse("2026-12-10T03:00:00Z"));

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }

        void advanceSeconds(long seconds) {
            current.updateAndGet(prev -> prev.plusSeconds(seconds));
        }
    }

    private record LogEntry(String level, String event, Map<String, Object> fields, Throwable error) {}

    private static final class CapturingLogPort implements DiagnosticLogPort {
        final List<LogEntry> entries = new CopyOnWriteArrayList<>();

        @Override
        public void info(String event, Map<String, Object> fields) {
            entries.add(new LogEntry("INFO", event, fields, null));
        }

        @Override
        public void warn(String event, Map<String, Object> fields) {
            entries.add(new LogEntry("WARN", event, fields, null));
        }

        @Override
        public void warn(String event, Map<String, Object> fields, Throwable error) {
            entries.add(new LogEntry("WARN", event, fields, error));
        }

        @Override
        public void error(String event, Map<String, Object> fields, Throwable error) {
            entries.add(new LogEntry("ERROR", event, fields, error));
        }
    }

    @Test
    void renewIfDueThrowsLeaseLostExceptionImmediatelyAndHaltsRemainingItemsWithoutClobberingNewHolder() {
        var clock = new MutableClock();
        var logA = new CapturingLogPort();
        try (var db = new MemoryUnitOfWork()) {
            var supportA = new CaseSupport(
                    db, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET), clock, Settings.local(),
                    logA);
            var supportB = new CaseSupport(
                    db, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET), clock, Settings.local());
            var coordinatorA = new JobLeaseCoordinator(supportA, "instance-A");
            var coordinatorB = new JobLeaseCoordinator(supportB, "instance-B");

            String leaseName = "job:p0-fencing-batch";
            String holderA = "instance-A#run-1";
            String holderB = "instance-B#takeover-1";
            Duration ttl = Duration.ofSeconds(10);

            List<String> pendingItems = List.of("item-1", "item-2", "item-3", "item-4", "item-5");
            List<String> executedItems = new ArrayList<>();
            var versionOwnedByB = new AtomicReference<Long>();

            LeaseLostException thrown = assertThrows(LeaseLostException.class, () -> coordinatorA.tryRunWithLease(
                    leaseName,
                    holderA,
                    ttl,
                    () -> {
                        for (String item : pendingItems) {
                            JobProgress.advanced();
                            executedItems.add(item);
                            if ("item-1".equals(item)) {
                                // 第一条执行完成后模拟实例 A 停顿超过 TTL，实例 B 抢占租约
                                clock.advanceSeconds(15);
                                assertTrue(coordinatorB.tryAcquire(leaseName, holderB, ttl),
                                        "Instance B must acquire expired lease");
                                SchedulerLease leaseByB = db.readOnly(tx -> tx.get(SchedulerLease.class, leaseName));
                                versionOwnedByB.set(leaseByB.version());
                            }
                        }
                        return executedItems.size();
                    },
                    () -> 0));

            // 1. 精确抛出含上下文的 LeaseLostException
            assertEquals(leaseName, thrown.leaseName());
            assertEquals(holderA, thrown.holderToken());

            // 2. 失锁后后续待处理条目（item-2..item-5）执行次数严格为 0
            assertEquals(List.of("item-1"), executedItems,
                    "Remaining items after lease takeover must execute 0 times");

            // 3. 实例 A 未破坏或释放实例 B 抢占的新租约
            SchedulerLease leaseAfterAbort = db.readOnly(tx -> tx.get(SchedulerLease.class, leaseName));
            assertEquals(holderB, leaseAfterAbort.holderId());
            assertEquals("LEASED", leaseAfterAbort.state());
            assertEquals(versionOwnedByB.get(), leaseAfterAbort.version(),
                    "Lost holder A must never mutate or release B's active lease");
            assertTrue(leaseAfterAbort.isHeldAt(clock.instant()));

            // 4. 清晰记录失锁告警日志
            assertTrue(logA.entries.stream().anyMatch(
                    e -> "WARN".equals(e.level()) && "job.lease.lost".equals(e.event())),
                    "Expected WARN log 'job.lease.lost'");
        }
    }

    @Test
    void reliabilityJobsExpireAbortsRemainingOrderBatchOnLeaseLossWithoutClobberingNewHolder() {
        var clock = new MutableClock();
        var logA = new CapturingLogPort();
        try (var db = new MemoryUnitOfWork()) {
            var supportB = new CaseSupport(
                    db, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET), clock, Settings.local());
            var coordinatorB = new JobLeaseCoordinator(supportB, "expire-B");

            // 预置 4 笔已超时的待支付订单及对应库存预占
            db.transact(tx -> {
                tx.save(new InventoryItem("stk_fence_1", 0, "mer_fence", 10, 4, 0, true), -1);
                for (int i = 1; i <= 4; i++) {
                    String orderId = "ord_fence_" + i;
                    var line = new OrderLine("line_1", "lst_1", "stk_fence_1", 0, "货品", 1, 1000L, "TEST", "{}",
                            null, FulfillmentMode.COMPANY_WAREHOUSE, "", "", null);
                    var delivery = new Delivery("SHIP", "收货人", "13800001111", "杭州市", "", "", "", "");
                    tx.save(new TradeOrder(orderId, 0, "buyer_fence", "mer_fence", "WHOLESALE", List.of(line),
                            1000L, 0L, 1000L, delivery, "payee_1", "PENDING_PAYMENT", "UNPAID",
                            Map.of(), Map.of(), RefundBudget.empty(),
                            clock.instant().minusSeconds(3600), clock.instant().minusSeconds(60), "MERCHANT"), -1);
                    tx.save(new StockReservation(orderId, 0, "buyer_fence", "mer_fence",
                            Map.of("stk_fence_1", 1), clock.instant().minusSeconds(60), "RESERVED"), -1);
                }
                return null;
            });

            String holderB = "expire-B#winner";
            Duration ttl = Duration.ofSeconds(10);
            var cancelledCount = new AtomicInteger();
            var takeoverTriggered = new AtomicInteger();
            var versionOwnedByB = new AtomicReference<Long>();

            // 在第 1 笔超时关单事务提交完成后、进入第 2 笔处理前，模拟实例 A 停顿超过 TTL 且实例 B 接管租约
            var hookedDbA = new MemoryUnitOfWork.DelegatingUnitOfWork(db) {
                @Override
                public <T> T transact(Function<Repository, T> work) {
                    T result = super.transact(work);
                    long cancelledNow = db.readOnly(tx -> tx.query(
                            TradeOrder.class, new Repository.Query(null, null, "CANCELLED", null, 10)).size());
                    if (cancelledNow == 1 && takeoverTriggered.compareAndSet(0, 1)) {
                        cancelledCount.set(1);
                        clock.advanceSeconds(15);
                        assertTrue(coordinatorB.tryAcquire(ReliabilityJobs.LEASE_EXPIRE, holderB, ttl),
                                "Instance B must take over expired expire lease");
                        SchedulerLease leaseByB = db.readOnly(
                                tx -> tx.get(SchedulerLease.class, ReliabilityJobs.LEASE_EXPIRE));
                        versionOwnedByB.set(leaseByB.version());
                    }
                    return result;
                }
            };
            var supportA = new CaseSupport(
                    hookedDbA,
                    new StrictJacksonJsonCodec(),
                    new SecurityAdapter(TEST_PICKUP_SECRET),
                    clock,
                    Settings.local(),
                    logA);
            var payA = new PaymentCases(supportA, null, TransactionalPaymentReservationRepository::new);
            var jobsA = new ReliabilityJobs(supportA, supportA, payA, ttl);

            int expiredByA = jobsA.expire();

            // 1. 仅第一笔完成超时关单，后续 3 笔立即中止
            assertEquals(1, expiredByA);
            assertEquals(1, cancelledCount.get());

            // 2. 剩余 3 笔订单仍保持 PENDING_PAYMENT
            assertEquals("CANCELLED", db.readOnly(tx -> tx.get(TradeOrder.class, "ord_fence_1").state()));
            for (int i = 2; i <= 4; i++) {
                String id = "ord_fence_" + i;
                assertEquals("PENDING_PAYMENT", db.readOnly(tx -> tx.get(TradeOrder.class, id).state()),
                        "Untouched order " + id + " must remain PENDING_PAYMENT");
            }

            // 3. 实例 B 抢占的新租约完好无损
            SchedulerLease leaseAfterExpire = db.readOnly(
                    tx -> tx.get(SchedulerLease.class, ReliabilityJobs.LEASE_EXPIRE));
            assertEquals(holderB, leaseAfterExpire.holderId());
            assertEquals("LEASED", leaseAfterExpire.state());
            assertEquals(versionOwnedByB.get(), leaseAfterExpire.version());
            assertTrue(leaseAfterExpire.isHeldAt(clock.instant()));

            // 4. 仅记录清晰告警日志，无 ERROR 异常吞咽日志
            assertTrue(logA.entries.stream().anyMatch(
                    e -> "WARN".equals(e.level()) && "job.expire.lease_lost".equals(e.event())),
                    "Expected WARN log 'job.expire.lease_lost'");
            assertEquals(0L, logA.entries.stream().filter(e -> "ERROR".equals(e.level())).count(),
                    "Lease loss must be logged as WARN, never as delivery ERROR");
        }
    }
}
