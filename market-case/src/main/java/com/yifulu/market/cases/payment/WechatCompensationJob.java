package com.yifulu.market.cases.payment;

import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.JobLeaseCoordinator;
import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.JobScan;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.shared.Repository;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

public final class WechatCompensationJob {
    public static final String LEASE_WECHAT_SWEEP = "job:wechat.sweep";

    private final java.util.concurrent.locks.ReentrantLock sweepLock = new java.util.concurrent.locks.ReentrantLock();
    private final CaseRuntime runtime;
    private final WechatPayPort port;
    private final Consumer<PaymentOrder> reconcilePayment;
    private final BiConsumer<RefundOrder, PaymentOrder> reconcileRefund;
    private final JobLeaseCoordinator leaseCoordinator;
    private final Duration leaseTtl;

    public WechatCompensationJob(CaseRuntime runtime, WechatPayPort port, Consumer<PaymentOrder> reconcilePayment,
            BiConsumer<RefundOrder, PaymentOrder> reconcileRefund) {
        this(runtime, port, reconcilePayment, reconcileRefund, JobLeaseCoordinator.DEFAULT_TTL);
    }

    public WechatCompensationJob(CaseRuntime runtime, WechatPayPort port, Consumer<PaymentOrder> reconcilePayment,
            BiConsumer<RefundOrder, PaymentOrder> reconcileRefund, Duration leaseTtl) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.port = port;
        this.reconcilePayment = reconcilePayment;
        this.reconcileRefund = reconcileRefund;
        this.leaseCoordinator = new JobLeaseCoordinator(this.runtime);
        this.leaseTtl = Objects.requireNonNull(leaseTtl, "leaseTtl");
    }

    /** 持久化意图扫描，可被多实例重复执行；数据库调度租约互斥 + 外部原单号幂等 + 本地事务/CAS去重。只扫描已获财务授权(EXECUTING/UNKNOWN)的微信退款，绝不绕过审批触发 REQUESTED 退款。 */
    public Map<String, Integer> sweep() {
        if (!sweepLock.tryLock())
            return Map.of("checked", 0, "failures", 0, "abnormalRefunds", 0);
        var checked = new AtomicInteger();
        var failures = new AtomicInteger();
        try {
            return leaseCoordinator.tryRunWithLease(
                    LEASE_WECHAT_SWEEP,
                    leaseTtl,
                    () -> reconcileDue(checked, failures),
                    () -> Map.of("checked", 0, "failures", 0, "abnormalRefunds", 0));
        } catch (LeaseLostException lost) {
            runtime.log().warn("job.wechat_reconcile.lease_lost", Map.of(
                    "lease", lost.leaseName(),
                    "holder", lost.holderToken(),
                    "checkedBeforeLoss", checked.get(),
                    "failuresBeforeLoss", failures.get()));
            return Map.of("checked", checked.get(), "failures", failures.get(), "abnormalRefunds", 0);
        } finally {
            sweepLock.unlock();
        }
    }

    private Map<String, Integer> reconcileDue(AtomicInteger checked, AtomicInteger failures) {
        var payments = JobScan.due(runtime.uow(), PaymentOrder.class, PaymentOrderState.PENDING.name(), runtime.now(),
                ignored -> java.time.Instant.EPOCH, 20, 20);
        for (var payment : payments) {
            JobProgress.advanced();
            try {
                if (payment.channelEnum() == PaymentChannel.WECHAT
                        && port.configured(payment.merchantId(), payment.payeeRef())) {
                    reconcilePayment.accept(payment);
                    checked.incrementAndGet();
                }
            } catch (LeaseLostException lost) {
                throw lost;
            } catch (RuntimeException error) {
                runtime.log().error(
                        "job.wechat_reconcile.payment_failed",
                        Map.of(
                                "paymentId", payment.id(),
                                "orderId", payment.orderId(),
                                "merchantId", payment.merchantId()),
                        error);
                failures.incrementAndGet();
            }
        }
        for (RefundOrderState state : List.of(RefundOrderState.EXECUTING, RefundOrderState.UNKNOWN)) {
            var refunds = JobScan.due(runtime.uow(), RefundOrder.class, state.name(), runtime.now(),
                    ignored -> java.time.Instant.EPOCH, 20, 20);
            for (var refund : refunds) {
                JobProgress.advanced();
                try {
                    var payment = runtime.uow().readOnly(tx -> tx.get(PaymentOrder.class, refund.paymentId()));
                    if (payment.channelEnum() != PaymentChannel.WECHAT
                            || !port.configured(payment.merchantId(), payment.payeeRef()))
                        continue;
                    reconcileRefund.accept(refund, payment);
                    checked.incrementAndGet();
                } catch (LeaseLostException lost) {
                    throw lost;
                } catch (RuntimeException error) {
                    runtime.log().error(
                            "job.wechat_reconcile.refund_failed",
                            Map.of(
                                    "refundId", refund.id(),
                                    "orderId", refund.orderId(),
                                    "paymentId", refund.paymentId(),
                                    "merchantId", refund.merchantId()),
                            error);
                    failures.incrementAndGet();
                }
            }
        }
        int abnormalRefunds = countAbnormal();
        if (abnormalRefunds > 0)
            runtime.log().warn("wechat.refund.abnormal_pending", Map.of("abnormalRefunds", abnormalRefunds));
        return Map.of("checked", checked.get(), "failures", failures.get(), "abnormalRefunds", abnormalRefunds);
    }
    private int countAbnormal() {
        return runtime.uow().readOnly(tx -> {
            int count = 0;
            String cursor = null;
            do {
                var page = tx.query(RefundOrder.class,
                        new Repository.Query(null, null, RefundOrderState.ABNORMAL.name(), cursor, 100));
                for (var refund : page) {
                    if (tx.find(PaymentOrder.class, refund.paymentId())
                            .map(payment -> payment.channelEnum() == PaymentChannel.WECHAT).orElse(false))
                        count++;
                }
                JobProgress.advanced();
                cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
            } while (cursor != null);
            return count;
        });
    }
}
