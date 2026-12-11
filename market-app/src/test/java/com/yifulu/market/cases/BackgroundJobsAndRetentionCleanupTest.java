package com.yifulu.market.cases;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.operations.RetentionCleanupCases;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.payment.WechatCompensationJob;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.JobLeaseCoordinator;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.cases.shared.Settings;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.identity.model.aggregate.Session;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.adapter.repository.TransactionalPaymentReservationRepository;
import com.yifulu.market.infrastructure.json.StrictJacksonJsonCodec;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.infrastructure.security.SecurityAdapter;
import com.yifulu.market.trigger.job.OrderExpirationJob;
import com.yifulu.market.trigger.job.RetentionCleanupJob;
import com.yifulu.market.trigger.job.SchedulerHeartbeat;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/**
 * Phase D-2 专项单元测试：
 * <ol>
 *   <li>P1-5：验证 {@link WechatCompensationJob} 严格限定 {@code channel = 'WECHAT'}，
 *       100% 忽略 BANK / TEST 支付单与退款单，不触发全表聚合 {@code tx.query(...)} 扫描，
 *       {@code countAbnormal()} 通过单次聚合计数完成且不含非微信异常单，并支持跨批分页不饿死尾部订单；</li>
 *   <li>P1-7：验证 {@link RetentionCleanupCases} 与 {@link RetentionCleanupJob} 按 {@code LIMIT 500}
 *       分批清理全部过期 {@code user_session} 与超过 30 天的 {@code command_receipt}，
 *       100% 完整保留未过期与边界时间点记录，同时严守分布式租约互斥与 P0-3 失锁围栏中断；</li>
 *   <li>触发器归位：验证 {@code com.yifulu.market.trigger.job} 定时触发器保持 {@link SchedulerHeartbeat}
 *       心跳探针与异常/失锁隔离语义。</li>
 * </ol>
 */
class BackgroundJobsAndRetentionCleanupTest {
    private static final String TEST_PICKUP_SECRET = "phase-d2-jobs-cleanup-test-secret-0123456789abcd";

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> current = new AtomicReference<>(
                Instant.parse("2026-12-10T08:00:00Z"));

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

    private static WechatPayPort configuredPort() {
        return new WechatPayPort() {
            @Override
            public boolean configured(String merchantId, String payeeRef) {
                return true;
            }

            @Override
            public Prepay prepay(PayRequest request) {
                throw new AssertionError("prepay not expected");
            }

            @Override
            public PaymentFact query(String merchantId, String payeeRef, String outTradeNo) {
                throw new AssertionError("query not expected");
            }

            @Override
            public void close(String merchantId, String payeeRef, String outTradeNo) {
                throw new AssertionError("close not expected");
            }

            @Override
            public RefundFact refund(RefundRequest request) {
                throw new AssertionError("refund not expected");
            }

            @Override
            public RefundFact queryRefund(String merchantId, String payeeRef, String outRefundNo) {
                throw new AssertionError("queryRefund not expected");
            }

            @Override
            public Notification notification(String accountKey, Map<String, String> headers, String rawBody) {
                throw new AssertionError("notification not expected");
            }
        };
    }

    @Test
    void wechatCompensationStrictlyIgnoresBankAndTestOrdersAndAvoidsFullScanOrNPlusOne() {
        var clock = new MutableClock();
        var log = new CapturingLogPort();
        var legacyQueryCalls = new AtomicInteger();
        var abnormalCountSqlCalls = new AtomicInteger();

        try (var rawDb = new MemoryUnitOfWork()) {
            // 预置 30 笔字典序靠前的 BANK PENDING + 10 笔 TEST PENDING + BANK 各状态退款（含 ABNORMAL）
            rawDb.transact(tx -> {
                for (int i = 0; i < 30; i++) {
                    String ordId = String.format(Locale.ROOT, "ord_00_bank_%02d", i);
                    String payId = "pay_" + ordId;
                    tx.save(new PaymentOrder(
                            payId, 0, "buyer_1", "mer_1", ordId, PaymentChannel.BANK.name(),
                            "payee_1", 10_000L, PaymentOrderState.PENDING.name(), null, null, 0L), -1);
                }
                for (int i = 0; i < 10; i++) {
                    String ordId = String.format(Locale.ROOT, "ord_01_test_%02d", i);
                    String payId = "pay_" + ordId;
                    tx.save(new PaymentOrder(
                            payId, 0, "buyer_1", "mer_1", ordId, PaymentChannel.TEST.name(),
                            "payee_1", 5_000L, PaymentOrderState.PENDING.name(), null, null, 0L), -1);
                }
                // BANK 退款单（EXECUTING / UNKNOWN / ABNORMAL）绝不可被微信补偿扫描或计入微信异常退款数
                for (int i = 0; i < 5; i++) {
                    String ordId = "ord_bank_ref_" + i;
                    String payId = "pay_" + ordId;
                    tx.save(new PaymentOrder(
                            payId, 0, "buyer_1", "mer_1", ordId, PaymentChannel.BANK.name(),
                            "payee_1", 20_000L, PaymentOrderState.SUCCEEDED.name(), "BANK_TX_" + i,
                            clock.instant(), 0L), -1);
                    tx.save(new RefundOrder(
                            "ref_00_bank_exec_" + i, 0, "buyer_1", "mer_1", ordId, payId, "as_b_e_" + i,
                            1_000L, RefundOrderState.EXECUTING.name(), null, null, "seller", "fin",
                            clock.instant(), null, "BANK", "EXECUTING"), -1);
                    tx.save(new RefundOrder(
                            "ref_00_bank_unk_" + i, 0, "buyer_1", "mer_1", ordId, payId, "as_b_u_" + i,
                            1_000L, RefundOrderState.UNKNOWN.name(), null, null, "seller", "fin",
                            clock.instant(), null, "BANK", "UNKNOWN"), -1);
                    tx.save(new RefundOrder(
                            "ref_00_bank_abn_" + i, 0, "buyer_1", "mer_1", ordId, payId, "as_b_a_" + i,
                            1_000L, RefundOrderState.ABNORMAL.name(), null, null, "seller", "fin",
                            clock.instant(), null, "BANK", "ABNORMAL"), -1);
                }
                // 3 笔 WECHAT PENDING 支付单
                for (int i = 0; i < 3; i++) {
                    String ordId = "ord_zz_wx_pending_" + i;
                    tx.save(new PaymentOrder(
                            "pay_" + ordId, 0, "buyer_1", "mer_1", ordId, PaymentChannel.WECHAT.name(),
                            "payee_1", 12_000L, PaymentOrderState.PENDING.name(), null, null, 0L), -1);
                }
                // WECHAT 退款单：2 笔 EXECUTING + 2 笔 UNKNOWN + 7 笔 ABNORMAL
                String wxPaidOrd = "ord_zz_wx_paid";
                String wxPaidPay = "pay_" + wxPaidOrd;
                tx.save(new PaymentOrder(
                        wxPaidPay, 0, "buyer_1", "mer_1", wxPaidOrd, PaymentChannel.WECHAT.name(),
                        "payee_1", 90_000L, PaymentOrderState.SUCCEEDED.name(), "WX_TX_1",
                        clock.instant(), 0L), -1);
                for (int i = 0; i < 2; i++) {
                    tx.save(new RefundOrder(
                            "ref_zz_wx_exec_" + i, 0, "buyer_1", "mer_1", wxPaidOrd, wxPaidPay, "as_w_e_" + i,
                            1_000L, RefundOrderState.EXECUTING.name(), null, null, "seller", "fin",
                            clock.instant(), null, "WECHAT", "EXECUTING"), -1);
                    tx.save(new RefundOrder(
                            "ref_zz_wx_unk_" + i, 0, "buyer_1", "mer_1", wxPaidOrd, wxPaidPay, "as_w_u_" + i,
                            1_000L, RefundOrderState.UNKNOWN.name(), null, null, "seller", "fin",
                            clock.instant(), null, "WECHAT", "UNKNOWN"), -1);
                }
                for (int i = 0; i < 7; i++) {
                    tx.save(new RefundOrder(
                            "ref_zz_wx_abn_" + i, 0, "buyer_1", "mer_1", wxPaidOrd, wxPaidPay, "as_w_a_" + i,
                            1_000L, RefundOrderState.ABNORMAL.name(), null, null, "seller", "fin",
                            clock.instant(), null, "WECHAT", "ABNORMAL"), -1);
                }
                return null;
            });

            var instrumentedDb = new MemoryUnitOfWork.DelegatingUnitOfWork(rawDb) {
                @Override
                public <T> T readOnly(Function<ReadRepository, T> work) {
                    return super.readOnly(tx -> work.apply(spyReadRepo(tx, legacyQueryCalls, abnormalCountSqlCalls)));
                }
            };
            var support = new CaseSupport(
                    instrumentedDb, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET),
                    clock, Settings.local(), log);

            List<String> reconciledPayments = new ArrayList<>();
            List<String> reconciledRefunds = new ArrayList<>();
            var job = new WechatCompensationJob(
                    support,
                    configuredPort(),
                    payment -> {
                        assertEquals(PaymentChannel.WECHAT, payment.channelEnum(),
                                "Non-WECHAT payment leaked into compensation: " + payment.id());
                        reconciledPayments.add(payment.id());
                    },
                    (refund, payment) -> {
                        assertEquals(PaymentChannel.WECHAT, payment.channelEnum(),
                                "Non-WECHAT refund leaked into compensation: " + refund.id());
                        reconciledRefunds.add(refund.id());
                    });

            Map<String, Integer> result = job.sweep();

            assertEquals(3, reconciledPayments.size());
            assertTrue(reconciledPayments.stream().allMatch(id -> id.startsWith("pay_ord_zz_wx_pending_")));
            assertEquals(4, reconciledRefunds.size());
            assertTrue(reconciledRefunds.stream().allMatch(id -> id.startsWith("ref_zz_wx_")));
            assertEquals(7, result.get("checked"));
            assertEquals(0, result.get("failures"));
            assertEquals(7, result.get("abnormalRefunds"),
                    "countAbnormal() must count ONLY WECHAT ABNORMAL refunds (7) and ignore BANK ABNORMAL refunds (5)");
            assertEquals(0, legacyQueryCalls.get(),
                    "WechatCompensationJob must NEVER call legacy full-hydration tx.query(...)");
            assertEquals(1, abnormalCountSqlCalls.get(),
                    "countAbnormal() must execute exactly 1 SQL JOIN COUNT(*) call");
        }
    }

    @Test
    void wechatCompensationPaginatesBeyondSingleBatchWithoutStarvingTailPayments() {
        var clock = new MutableClock();
        try (var db = new MemoryUnitOfWork()) {
            db.transact(tx -> {
                for (int i = 1; i <= 65; i++) {
                    String ordId = String.format(Locale.ROOT, "ord_wx_page_%03d", i);
                    tx.save(new PaymentOrder(
                            "pay_" + ordId, 0, "buyer_1", "mer_1", ordId, PaymentChannel.WECHAT.name(),
                            "payee_1", 2_000L, PaymentOrderState.PENDING.name(), null, null, 0L), -1);
                }
                return null;
            });
            var support = new CaseSupport(
                    db, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET),
                    clock, Settings.local());
            List<String> visited = new ArrayList<>();
            var job = new WechatCompensationJob(
                    support,
                    configuredPort(),
                    payment -> visited.add(payment.id()),
                    (refund, payment) -> {
                    });

            Map<String, Integer> result = job.sweep();
            assertEquals(65, result.get("checked"));
            assertEquals(65, visited.size());
            assertEquals("pay_ord_wx_page_001", visited.get(0));
            assertEquals("pay_ord_wx_page_065", visited.get(64));
        }
    }

    @Test
    void retentionCleanupDeletesExpiredSessionsAndOver30DayReceiptsInLimit500BatchesAndPreservesFreshRows() {
        var clock = new MutableClock();
        var log = new CapturingLogPort();
        Instant now = clock.instant();
        Instant receiptCutoff = now.minus(RetentionCleanupCases.DEFAULT_COMMAND_RECEIPT_RETENTION);

        try (var db = new MemoryUnitOfWork()) {
            // 1) 写入 1,150 条过期会话 + 35 条未过期会话（含精确边界 expiresAt == now）
            db.transact(tx -> {
                for (int i = 0; i < 1_150; i++) {
                    String id = String.format(Locale.ROOT, "%064x", i + 1);
                    db.userSessionStore().insert(new Session(
                            id, 0, "user_" + (i % 10), now.minusSeconds(1 + i), false));
                }
                // 精确边界：expiresAt == now（严格 < cutoff，因此必须完整保留）
                db.userSessionStore().insert(new Session(
                        String.format(Locale.ROOT, "%064x", 900_000), 0, "user_boundary", now, false));
                for (int i = 1; i < 35; i++) {
                    String id = String.format(Locale.ROOT, "%064x", 900_000 + i);
                    db.userSessionStore().insert(new Session(
                            id, 0, "user_fresh", now.plusSeconds(60L * i), false));
                }
                // 2) 写入 1,120 条超过 30 天的 command_receipt + 25 条保留期内回执（含精确边界 createdAt == now - 30d）
                for (int i = 0; i < 1_120; i++) {
                    String id = String.format(Locale.ROOT, "rcpt_old_%04d", i);
                    tx.save(new CommandReceipt(
                            id, 0, "user_" + (i % 10), "PlaceOrder", "fp_" + i, "TradeOrder", "{}",
                            receiptCutoff.minusSeconds(1 + i)), -1);
                }
                tx.save(new CommandReceipt(
                        "rcpt_boundary_exact", 0, "user_boundary", "PlaceOrder", "fp_b", "TradeOrder", "{}",
                        receiptCutoff), -1);
                for (int i = 1; i < 25; i++) {
                    String id = String.format(Locale.ROOT, "rcpt_fresh_%04d", i);
                    tx.save(new CommandReceipt(
                            id, 0, "user_fresh", "PlaceOrder", "fp_f_" + i, "TradeOrder", "{}",
                            receiptCutoff.plusSeconds(60L * i)), -1);
                }
                return null;
            });

            var support = new CaseSupport(
                    db, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET),
                    clock, Settings.local(), log);
            var cleanupCases = new RetentionCleanupCases(support, support.userSessionStore());

            RetentionCleanupCases.CleanupResult firstRun = cleanupCases.cleanupExpired();
            assertFalse(firstRun.leaseLost());
            assertEquals(1_150, firstRun.deletedSessions());
            assertEquals(3, firstRun.sessionBatches(),
                    "1,150 rows with LIMIT 500 must execute 3 batches (500+500+150)");
            assertEquals(1_120, firstRun.deletedCommandReceipts());
            assertEquals(3, firstRun.commandReceiptBatches(),
                    "1,120 rows with LIMIT 500 must execute 3 batches (500+500+120)");

            // 未过期与精确边界记录 100% 完整保留
            List<Session> remainingSessions = db.allSessions();
            assertEquals(35, remainingSessions.size());
            assertTrue(remainingSessions.stream().allMatch(s -> !s.expiresAt().isBefore(now)));
            assertTrue(db.userSessionStore().findById(String.format(Locale.ROOT, "%064x", 900_000)).isPresent());

            List<CommandReceipt> remainingReceipts = db.readOnly(
                    tx -> tx.query(CommandReceipt.class, Repository.Query.all()));
            assertEquals(25, remainingReceipts.size());
            assertTrue(remainingReceipts.stream().allMatch(r -> !r.createdAt().isBefore(receiptCutoff)));
            assertTrue(db.readOnly(tx -> tx.find(CommandReceipt.class, "rcpt_boundary_exact")).isPresent());

            // 再次通过 trigger/job/RetentionCleanupJob 执行保持幂等零删除且刷新心跳
            var heartbeat = new SchedulerHeartbeat(log, 30_000L);
            heartbeat.recordHeartbeatForTest(0L);
            assertFalse(heartbeat.healthy());
            var cleanupJob = new RetentionCleanupJob(cleanupCases, heartbeat);
            cleanupJob.run();
            assertTrue(heartbeat.healthy());
            assertEquals(35, db.allSessions().size());
            assertEquals(25, db.readOnly(tx -> tx.query(CommandReceipt.class, Repository.Query.all())).size());
        }
    }

    @Test
    void retentionCleanupEnforcesP03LeaseFencingAbortBetweenBatches() {
        var clock = new MutableClock();
        var logA = new CapturingLogPort();
        Instant now = clock.instant();

        try (var db = new MemoryUnitOfWork()) {
            db.transact(tx -> {
                for (int i = 0; i < 1_200; i++) {
                    String id = String.format(Locale.ROOT, "%064x", i + 10);
                    db.userSessionStore().insert(new Session(
                            id, 0, "user_fence", now.minusSeconds(10 + i), false));
                }
                return null;
            });

            var supportB = new CaseSupport(
                    db, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET),
                    clock, Settings.local());
            var coordinatorB = new JobLeaseCoordinator(supportB, "cleanup-B");

            Duration ttl = Duration.ofSeconds(10);
            String holderB = "cleanup-B#winner";
            var takeoverDone = new AtomicInteger();
            var versionOwnedByB = new AtomicReference<Long>();

            // 第 1 批（500 条）删除提交后，模拟实例 A 停顿超过 TTL 且实例 B 接管租约
            var hookedDbA = new MemoryUnitOfWork.DelegatingUnitOfWork(db) {
                @Override
                public <T> T transact(Function<Repository, T> work) {
                    T res = super.transact(work);
                    if (db.allSessions().size() == 700 && takeoverDone.compareAndSet(0, 1)) {
                        clock.advanceSeconds(15);
                        assertTrue(
                                coordinatorB.tryAcquire(RetentionCleanupCases.LEASE_RETENTION_CLEANUP, holderB, ttl));
                        versionOwnedByB.set(db.readOnly(
                                tx -> tx.get(SchedulerLease.class, RetentionCleanupCases.LEASE_RETENTION_CLEANUP))
                                .version());
                    }
                    return res;
                }
            };

            var supportA = new CaseSupport(
                    hookedDbA, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET),
                    clock, Settings.local(), logA);
            var cleanupA = new RetentionCleanupCases(
                    supportA, supportA.userSessionStore(), ttl, 500, 100, Duration.ofDays(30));

            RetentionCleanupCases.CleanupResult resA = cleanupA.cleanupExpired();
            assertTrue(resA.leaseLost(), "Lost lease between batches must immediately abort via P0-3 fencing");
            assertEquals(500, resA.deletedSessions(), "Only batch #1 (500 rows) may execute before fencing abort");
            assertEquals(1, resA.sessionBatches());
            assertEquals(700, db.allSessions().size(), "Remaining 700 expired sessions must remain untouched by A");

            // 实例 B 抢占的新租约必须完好无损
            SchedulerLease leaseAfterAbort = db.readOnly(
                    tx -> tx.get(SchedulerLease.class, RetentionCleanupCases.LEASE_RETENTION_CLEANUP));
            assertEquals(holderB, leaseAfterAbort.holderId());
            assertEquals("LEASED", leaseAfterAbort.state());
            assertEquals(versionOwnedByB.get(), leaseAfterAbort.version());
            assertTrue(logA.entries.stream().anyMatch(
                    e -> "WARN".equals(e.level()) && "job.retention_cleanup.lease_lost".equals(e.event())));
        }
    }

    @Test
    void triggerJobsIsolateRuntimeErrorsAndLeaseLossWhilePreservingHeartbeat() {
        var clock = new MutableClock();
        var log = new CapturingLogPort();
        var heartbeat = new SchedulerHeartbeat(log, 30_000L);

        heartbeat.recordHeartbeatForTest(0L);
        assertFalse(heartbeat.healthy());

        heartbeat.runIsolated("failing-job", () -> {
            throw new IllegalStateException("simulated failure");
        });
        assertTrue(heartbeat.healthy(), "Heartbeat must stay healthy after isolated job error");
        assertTrue(log.entries.stream().anyMatch(
                e -> "ERROR".equals(e.level()) && "job.scheduled_failed".equals(e.event())));

        heartbeat.runIsolated("fenced-job", () -> {
            throw new LeaseLostException("job:test", "holder#1");
        });
        assertTrue(log.entries.stream().anyMatch(
                e -> "WARN".equals(e.level()) && "job.scheduled_lease_lost".equals(e.event())));

        try (var db = new MemoryUnitOfWork()) {
            var support = new CaseSupport(
                    db, new StrictJacksonJsonCodec(), new SecurityAdapter(TEST_PICKUP_SECRET),
                    clock, Settings.local(), log);
            var payments = new PaymentCases(support, null, TransactionalPaymentReservationRepository::new);
            var reliabilityJobs = new ReliabilityJobs(support, support, payments, Duration.ofSeconds(30));
            var orderJob = new OrderExpirationJob(reliabilityJobs, heartbeat);
            heartbeat.recordHeartbeatForTest(0L);
            orderJob.run();
            assertTrue(heartbeat.healthy());
        }
    }

    private static ReadRepository spyReadRepo(
            ReadRepository delegate,
            AtomicInteger legacyQueryCalls,
            AtomicInteger abnormalCountSqlCalls) {
        Class<?>[] interfaces = delegate instanceof CatalogReadRepository
                ? new Class<?>[]{CatalogReadRepository.class}
                : new Class<?>[]{ReadRepository.class};
        return (ReadRepository) Proxy.newProxyInstance(
                ReadRepository.class.getClassLoader(),
                interfaces,
                (proxy, method, args) -> {
                    if ("query".equals(method.getName()) && args != null && args.length >= 1) {
                        if (args[0] == PaymentOrder.class || args[0] == RefundOrder.class) {
                            legacyQueryCalls.incrementAndGet();
                        }
                    }
                    if ("countRefundOrdersByPaymentChannelAndState".equals(method.getName())) {
                        abnormalCountSqlCalls.incrementAndGet();
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (java.lang.reflect.InvocationTargetException ex) {
                        throw ex.getTargetException();
                    }
                });
    }
}
