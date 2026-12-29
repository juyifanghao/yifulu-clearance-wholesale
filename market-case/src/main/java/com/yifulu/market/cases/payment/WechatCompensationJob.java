package com.yifulu.market.cases.payment;

import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.JobLeaseCoordinator;
import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

public final class WechatCompensationJob {
    public static final String LEASE_WECHAT_SWEEP = "job:wechat.sweep";
    private static final int BATCH_SIZE = 50;
    private static final int MAX_BATCH_ROUNDS = 20;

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
        reconcilePendingWechatPayments(checked, failures);
        for (RefundOrderState state : List.of(RefundOrderState.EXECUTING, RefundOrderState.UNKNOWN)) {
            reconcileWechatRefundsInState(state, checked, failures);
        }
        int abnormalRefunds = countAbnormal();
        if (abnormalRefunds > 0) {
            runtime.log().warn("wechat.refund.abnormal_pending", Map.of("abnormalRefunds", abnormalRefunds));
        }
        return Map.of("checked", checked.get(), "failures", failures.get(), "abnormalRefunds", abnormalRefunds);
    }

    private void reconcilePendingWechatPayments(AtomicInteger checked, AtomicInteger failures) {
        String afterId = "";
        for (int round = 0; round < MAX_BATCH_ROUNDS; round++) {
            final String cursor = afterId;
            var paymentIds = runtime.uow().readOnly(tx -> tx.findPaymentOrderIdsByChannelAndState(
                    PaymentChannel.WECHAT.name(), PaymentOrderState.PENDING.name(), cursor, BATCH_SIZE));
            JobProgress.advanced();
            if (paymentIds.isEmpty()) {
                break;
            }
            var paymentsById = runtime.uow().readOnly(tx -> tx.findAll(PaymentOrder.class, paymentIds));
            for (String paymentId : paymentIds) {
                JobProgress.advanced();
                var payment = paymentsById.get(paymentId);
                if (payment == null) {
                    continue;
                }
                try {
                    if (payment.channelEnum() == PaymentChannel.WECHAT
                            && payment.isPending()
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
            if (paymentIds.size() < BATCH_SIZE) {
                break;
            }
            afterId = paymentIds.get(paymentIds.size() - 1);
        }
    }

    private void reconcileWechatRefundsInState(
            RefundOrderState state, AtomicInteger checked, AtomicInteger failures) {
        String afterId = "";
        for (int round = 0; round < MAX_BATCH_ROUNDS; round++) {
            final String cursor = afterId;
            var refundIds = runtime.uow().readOnly(tx -> tx.findRefundOrderIdsByPaymentChannelAndState(
                    PaymentChannel.WECHAT.name(), state.name(), cursor, BATCH_SIZE));
            JobProgress.advanced();
            if (refundIds.isEmpty()) {
                break;
            }
            var loaded = runtime.uow().readOnly(tx -> {
                var refunds = tx.findAll(RefundOrder.class, refundIds);
                var payIds = refunds.values().stream().map(RefundOrder::paymentId).distinct().toList();
                var pays = payIds.isEmpty() ? Map.<String, PaymentOrder>of() : tx.findAll(PaymentOrder.class, payIds);
                return Map.entry(refunds, pays);
            });
            for (String refundId : refundIds) {
                JobProgress.advanced();
                var refund = loaded.getKey().get(refundId);
                var payment = refund == null ? null : loaded.getValue().get(refund.paymentId());
                if (payment == null) {
                    continue;
                }
                try {
                    if (refund.stateEnum() != state
                            || payment.channelEnum() != PaymentChannel.WECHAT
                            || !port.configured(payment.merchantId(), payment.payeeRef())) {
                        continue;
                    }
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
            if (refundIds.size() < BATCH_SIZE) {
                break;
            }
            afterId = refundIds.get(refundIds.size() - 1);
        }
    }

    private int countAbnormal() {
        int count = runtime.uow().readOnly(tx -> tx.countRefundOrdersByPaymentChannelAndState(
                PaymentChannel.WECHAT.name(), RefundOrderState.ABNORMAL.name()));
        JobProgress.advanced();
        return count;
    }
}
