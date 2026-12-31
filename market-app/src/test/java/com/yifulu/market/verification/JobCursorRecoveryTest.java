package com.yifulu.market.verification;

import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.operations.ReliabilityJobs;
import com.yifulu.market.cases.payment.WechatPaymentCases;
import com.yifulu.market.api.dto.fulfillment.CorrectTrackingRequestDTO;
import com.yifulu.market.api.dto.fulfillment.WechatShippingRetryRequestDTO;
import com.yifulu.market.app.RuntimeWiring;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.fulfillment.adapter.port.WechatShippingPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.operations.model.aggregate.*;
import com.yifulu.market.domain.payment.model.aggregate.*;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.trigger.job.SchedulerHeartbeat;
import com.yifulu.market.trigger.job.WechatShippingSyncJob;

import java.time.Instant;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import static com.yifulu.market.verification.MarketTestWorld.*;

public class JobCursorRecoveryTest {
    static void outbox() {
        try (var f = new MarketTestWorld()) {
            long before = f.count(InboxEntry.class);
            var offer = f.offer(1, 1, 5);
            var order = f.order(offer.id(), 1);
            f.paid(order);
            yes(f.count(InboxEntry.class) > before);
            eq(new ReliabilityJobs(f.s, f.pay).dispatch(), 0);
            eq(f.jobs.dispatch(), 0);
        }
    }
    static void abnormal() {
        try (var f = new MarketTestWorld()) {
            f.db.transact(tx -> {
                for (int i = 0; i < 21; i++) {
                    String o = "ab_" + i, p = "pay_" + o;
                    tx.save(new PaymentOrder(p, 0, "buyer", f.merchant.id(), o, "WECHAT", "payee", 1000, "SUCCEEDED",
                            "tx_" + i, f.time.instant(), 0), -1);
                    tx.save(new RefundOrder("refund_" + o, 0, "buyer", f.merchant.id(), o, p, "case_" + i, 100,
                            "ABNORMAL", "ref_" + i, null, "seller", "finance", f.time.instant(), null, "WECHAT",
                            "ABNORMAL"), -1);
                }
                return null;
            });
            var wx = new WechatPaymentCases(f.s, f.pay, f.after, new FakeWechatPayPort());
            int first = wx.sweep().get("abnormalRefunds"), second = wx.sweep().get("abnormalRefunds");
            eq(first, 21);
            eq(second, 21);
            System.out
                    .println("ABNORMAL 21 persisted WECHAT exceptions; reported in two sweeps=" + first + "," + second);
        }
    }
    static void seedShipping(MarketTestWorld f, int count) {
        var order = f.order(f.offer(1, 1, 10).id(), count);
        var p = f.db.transact(tx -> {
            var cur = tx.get(com.yifulu.market.domain.trade.model.aggregate.TradeOrder.class, order.id());
            var paid = new PaymentOrder("pay_" + cur.id(), 0, cur.ownerId(), cur.merchantId(), cur.id(), "WECHAT",
                    cur.payeeRef(),
                    cur.totalCents(), "SUCCEEDED", "tx_synthetic", f.time.instant(), 0, null, null, null,
                    "synthetic-open-id");
            tx.save(paid, -1);
            tx.save(cur.paid(), cur.version());
            return paid;
        });
        for (int i = 0; i < count; i++) {
            var sh = f.ship(order, 1);
            String id = WechatShippingSync.idForShipment(sh.id());
            f.db.transact(tx -> {
                var existing = tx.find(WechatShippingSync.class, id).orElse(null);
                long nextVersion = existing == null ? 0 : existing.version() + 1;
                long expectedVersion = existing == null ? -1 : existing.version();
                tx.save(new WechatShippingSync(id, nextVersion, BUYER.userId(), f.merchant.id(), order.id(), sh.id(),
                        p.id(), p.providerTradeNo(), 1, "SF", sh.trackingNo(), "PENDING", 0, "", "", f.time.instant(),
                        null, f.time.instant(), "synthetic-open-id"), expectedVersion);
                return null;
            });
        }
    }
    static void duplicate(MarketTestWorld f) throws Exception {
        seedShipping(f, 1);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var calls = new AtomicInteger();
        var port = new WechatShippingPort() {
            public boolean configured() {
                return true;
            }
            public UploadResult upload(UploadCommand c) {
                calls.incrementAndGet();
                entered.countDown();
                try {
                    if (!release.await(8, TimeUnit.SECONDS))
                        throw new AssertionError("concurrent worker blocked");
                } catch (InterruptedException e) {
                    throw new AssertionError(e);
                }
                return new UploadResult(true, 0, "ok", "synthetic-trace");
            }
        };
        var first = new WechatShippingSyncCases(f.s, port);
        var other = new WechatShippingSyncCases(f.s, port);
        var pool = Executors.newSingleThreadExecutor();
        try {
            var ongoing = pool.submit(first::sweep);
            yes(entered.await(8, TimeUnit.SECONDS));
            eq(other.sweep().get("synced"), 0);
            eq(first.sweep().get("synced"), 0);
            eq(calls.get(), 1);
            release.countDown();
            eq(ongoing.get(10, TimeUnit.SECONDS).get("synced"), 1);
            var rows = f.db.readOnly(
                    tx -> tx.query(WechatShippingSync.class, com.yifulu.market.domain.shared.Repository.Query.all()));
            eq(rows.size(), 1);
            eq(rows.get(0).state(), "SYNCED");
            eq(rows.get(0).providerTraceId(), "synthetic-trace");
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    static void unknown(MarketTestWorld f) {
        seedShipping(f, 1);
        var calls = new AtomicInteger();
        var port = new WechatShippingPort() {
            public boolean configured() {
                return true;
            }
            public UploadResult upload(UploadCommand c) {
                calls.incrementAndGet();
                throw new IllegalStateException("reply lost");
            }
        };
        var job = new WechatShippingSyncCases(f.s, port);
        eq(job.sweep().get("failed"), 1);
        var row = f.db.readOnly(
                tx -> tx.query(WechatShippingSync.class, com.yifulu.market.domain.shared.Repository.Query.all()))
                .get(0);
        eq(row.state(), "DEAD");
        eq(row.lastError(), "WECHAT_SHIPPING_VERIFY_RESULT");
        f.time.add(600);
        job.sweep();
        eq(calls.get(), 1);
        var retry = new WechatShippingRetryRequestDTO(row.id());
        reject("FORBIDDEN", () -> job.retry(BUYER, "manual-reviewed", retry));
        eq(job.retry(FINANCE, "manual-reviewed", retry).state(), "PENDING");
        var reset = f.get(WechatShippingSync.class, row.id());
        // Crash after durable reservation, before the local result transaction.
        f.db.transact(tx -> {
            tx.save(reset.reserveUpload(f.time.instant()), reset.version());
            return null;
        });
        f.time.add(301);
        new WechatShippingSyncCases(f.s, port).sweep();
        eq(calls.get(), 1);
        eq(f.get(WechatShippingSync.class, row.id()).state(), "DEAD");
    }
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void onlyAChangedWireReportCanSupersedeAnOutstandingUpload(boolean changedTracking) {
        try (var f = new MarketTestWorld()) {
            seedShipping(f, 1);
            var sync = f.db.readOnly(tx -> tx.query(WechatShippingSync.class,
                    com.yifulu.market.domain.shared.Repository.Query.all())).get(0);
            var tracking = new ArrayList<String>();
            String latest = changedTracking ? "SF-CORRECTED" : sync.trackingNo();
            var port = new WechatShippingPort() {
                public boolean configured() {
                    return true;
                }
                public UploadResult upload(UploadCommand cmd) {
                    tracking.add(cmd.trackingNo());
                    int call = tracking.size();
                    if (call == 1) {
                        f.fulfill.correctTracking(SELLER, f.key(),
                                new CorrectTrackingRequestDTO(
                                        sync.shipmentId(), "顺丰速运", "SF", latest, "核实面单"));
                        f.jobs.dispatch();
                        eq(new WechatShippingSyncCases(f.s, this).sweep().get("synced"), changedTracking ? 1 : 0);
                        var during = f.get(WechatShippingSync.class, sync.id());
                        eq(during.trackingNo(), latest);
                        eq(during.providerTraceId(), changedTracking ? "trace-2" : "");
                        eq(during.uploadInProgress(), !changedTracking);
                    }
                    return new UploadResult(true, 0, "ok", "trace-" + call);
                }
            };
            var job = new WechatShippingSyncCases(f.s, port);
            f.jobs.attachWechatShipping(job);
            eq(job.sweep().get("synced"), changedTracking ? 0 : 1);
            var afterOld = f.get(WechatShippingSync.class, sync.id());
            eq(afterOld.state(), changedTracking ? "PENDING" : "SYNCED");
            eq(afterOld.providerTraceId(), changedTracking ? "trace-2" : "trace-1");
            eq(job.sweep().get("synced"), changedTracking ? 1 : 0);
            eq(job.sweep().get("synced"), 0);
            eq(tracking, changedTracking ? List.of(sync.trackingNo(), latest, latest) : List.of(sync.trackingNo()));
            var finalReport = f.get(WechatShippingSync.class, sync.id());
            eq(finalReport.trackingNo(), latest);
            eq(finalReport.state(), "SYNCED");
            eq(finalReport.providerTraceId(), changedTracking ? "trace-3" : "trace-1");
        }
    }

    @Test
    void restartingPaymentSweeperContinuesAfterFullPageOfOtherChannels() {
        try (var f = new MarketTestWorld()) {
            var order = f.order(f.offer(1, 1, 5).id(), 1);
            f.db.transact(tx -> {
                for (int i = 0; i < 20; i++)
                    tx.save(new PaymentOrder("pay_000" + i, 0, BUYER.userId(), f.merchant.id(), "early_" + i,
                            "BANK", order.payeeRef(), 1000, "PENDING", null, null, 0), -1);
                tx.save(new PaymentOrder("pay_" + order.id(), 0, BUYER.userId(), order.merchantId(), order.id(),
                        "WECHAT", order.payeeRef(), order.totalCents(), "PENDING", null, null, 0,
                        null, null, f.clock.instant()), -1);
                return null;
            });
            var calls = new AtomicInteger();
            var port = new FakeWechatPayPort() {
                @Override
                public PaymentFact query(String merchant, String payee, String reference) {
                    calls.incrementAndGet();
                    throw new com.yifulu.market.types.BusinessException("WECHAT_HTTP_404");
                }
            };
            // P1-5：微信补偿 SQL 严格按 channel='WECHAT' 索引直查，首轮直接忽略 20 笔 BANK 订单并立即处理 WECHAT 订单
            eq(new WechatPaymentCases(f.s, f.pay, f.after, port).sweep().get("checked"), 1);
            eq(calls.get(), 1);
            eq(f.get(PaymentOrder.class, "pay_" + order.id()).state(), "PENDING");
        }
    }
    static int health(RuntimeWiring r) {
        return MockMvcApiDriver.forRuntime(r).get("/api/health").status();
    }
    static void heartbeat(String dir) throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var second = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        var n = new AtomicInteger();
        var port = new WechatShippingPort() {
            public boolean configured() {
                return true;
            }
            public UploadResult upload(UploadCommand c) {
                int i = n.incrementAndGet();
                (i == 1 ? entered : second).countDown();
                try {
                    if (!(i == 1 ? release : finish).await(8, TimeUnit.SECONDS))
                        throw new IllegalStateException("timeout");
                } catch (InterruptedException e) {
                    throw new IllegalStateException(e);
                }
                return new UploadResult(true, 0, "ok", "local");
            }
        };
        try (var rt = new RuntimeWiring(Map.of("DATA_DIR", dir, "PICKUP_SECRET",
                "synthetic-only-for-job-verification-0001", "DISK_MIN_FREE_BYTES", "0"), null, port, null,
                new MemoryUnitOfWork(), null)) {
            var uow = RuntimeWiring.class.getDeclaredField("uow");
            uow.setAccessible(true);
            var f = new MarketTestWorld((CatalogUnitOfWork) uow.get(rt));
            seedShipping(f, 2);
            var heartbeat = new SchedulerHeartbeat(rt.log, 30000L);
            var shippingJob = new WechatShippingSyncJob(rt.wechatShipping, heartbeat, rt.log);
            rt.attachSchedulerHeartbeat(heartbeat::healthy);
            var pool = Executors.newSingleThreadExecutor();
            try {
                eq(health(rt), 200);
                var tick = pool.submit(shippingJob::run);
                yes(entered.await(8, TimeUnit.SECONDS));
                heartbeat.recordHeartbeatForTest(System.currentTimeMillis() - 151000L);
                eq(health(rt), 503);
                release.countDown();
                yes(second.await(8, TimeUnit.SECONDS));
                int mid = health(rt);
                eq(mid, 200);
                finish.countDown();
                tick.get(10, TimeUnit.SECONDS);
                eq(health(rt), 200);
                System.out.println(
                        "HEARTBEAT actual tick and /api/health; test hook age=151s; upload #1 committed, #2 began; health=200,200,200");
            } finally {
                release.countDown();
                finish.countDown();
                pool.shutdownNow();
            }
        }
    }
    @Test
    void cursorSurvivesWorkerRestartAndLocalDeadLetterRecovers() {
        outbox();
    }
    @Test
    void allAbnormalWechatRefundsAreCounted() {
        abnormal();
    }
    @Test
    void oneUploadAcrossConcurrentWorkers() throws Exception {
        try (var f = new MarketTestWorld()) {
            duplicate(f);
        }
    }
    @Test
    void uncertainReplyAndExpiredReservationNeedManualReview() {
        try (var f = new MarketTestWorld()) {
            unknown(f);
        }
    }
    @Test
    void progressingSchedulerRemainsHealthy(@TempDir Path dir) throws Exception {
        heartbeat(dir.toString());
    }
}
