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
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Supplier;

public final class WechatCompensationJob {
    public static final String LEASE_WECHAT_SWEEP = "job:wechat.sweep";
    private static final int BATCH_SIZE = 50;
    private static final int MAX_BATCH_ROUNDS = 20;
    static final int QUERY_POOL_SIZE = 4;

    record PaymentTarget(PaymentOrder payment, TradeOrder order) {}

    record RefundTarget(RefundOrder refund, PaymentOrder payment) {}

    @FunctionalInterface
    interface BatchHandler<T> {
        void handle(
                List<T> batch,
                Supplier<ExecutorService> queryPoolSupplier,
                AtomicInteger checked,
                AtomicInteger failures);
    }

    private final java.util.concurrent.locks.ReentrantLock sweepLock = new java.util.concurrent.locks.ReentrantLock();
    private final CaseRuntime runtime;
    private final WechatPayPort port;
    private final BatchHandler<PaymentTarget> paymentBatchHandler;
    private final BatchHandler<RefundTarget> refundBatchHandler;
    private final boolean preloadOrders;
    private final JobLeaseCoordinator leaseCoordinator;
    private final Duration leaseTtl;

    public WechatCompensationJob(CaseRuntime runtime, WechatPayPort port, Consumer<PaymentOrder> reconcilePayment,
            BiConsumer<RefundOrder, PaymentOrder> reconcileRefund) {
        this(runtime, port, reconcilePayment, reconcileRefund, JobLeaseCoordinator.DEFAULT_TTL);
    }

    public WechatCompensationJob(CaseRuntime runtime, WechatPayPort port, Consumer<PaymentOrder> reconcilePayment,
            BiConsumer<RefundOrder, PaymentOrder> reconcileRefund, Duration leaseTtl) {
        this(runtime, port, leaseTtl,
                defaultPaymentBatchHandler(runtime, reconcilePayment),
                defaultRefundBatchHandler(runtime, reconcileRefund),
                false);
    }

    static WechatCompensationJob forBatches(
            CaseRuntime runtime,
            WechatPayPort port,
            BatchHandler<PaymentTarget> paymentBatchHandler,
            BatchHandler<RefundTarget> refundBatchHandler) {
        return new WechatCompensationJob(
                runtime, port, JobLeaseCoordinator.DEFAULT_TTL, paymentBatchHandler, refundBatchHandler, true);
    }

    private WechatCompensationJob(
            CaseRuntime runtime,
            WechatPayPort port,
            Duration leaseTtl,
            BatchHandler<PaymentTarget> paymentBatchHandler,
            BatchHandler<RefundTarget> refundBatchHandler,
            boolean preloadOrders) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.port = port;
        this.paymentBatchHandler = Objects.requireNonNull(paymentBatchHandler, "paymentBatchHandler");
        this.refundBatchHandler = Objects.requireNonNull(refundBatchHandler, "refundBatchHandler");
        this.preloadOrders = preloadOrders;
        this.leaseCoordinator = new JobLeaseCoordinator(this.runtime);
        this.leaseTtl = Objects.requireNonNull(leaseTtl, "leaseTtl");
    }

    private static BatchHandler<PaymentTarget> defaultPaymentBatchHandler(
            CaseRuntime runtime, Consumer<PaymentOrder> reconcilePayment) {
        return (batch, queryPoolSupplier, checked, failures) -> {
            for (PaymentTarget target : batch) {
                JobProgress.advanced();
                var payment = target.payment();
                try {
                    reconcilePayment.accept(payment);
                    checked.incrementAndGet();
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
        };
    }

    private static BatchHandler<RefundTarget> defaultRefundBatchHandler(
            CaseRuntime runtime, BiConsumer<RefundOrder, PaymentOrder> reconcileRefund) {
        return (batch, queryPoolSupplier, checked, failures) -> {
            for (RefundTarget target : batch) {
                JobProgress.advanced();
                var refund = target.refund();
                var payment = target.payment();
                try {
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
        };
    }

    private static ExecutorService newBoundedQueryPool() {
        var seq = new AtomicInteger();
        return Executors.newFixedThreadPool(QUERY_POOL_SIZE, runnable -> {
            Thread thread = new Thread(runnable, "wechat-reconcile-query-" + seq.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        });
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
        var poolRef = new AtomicReference<ExecutorService>();
        Supplier<ExecutorService> queryPoolSupplier = () -> {
            ExecutorService existing = poolRef.get();
            if (existing != null) {
                return existing;
            }
            ExecutorService created = newBoundedQueryPool();
            if (poolRef.compareAndSet(null, created)) {
                return created;
            }
            created.shutdownNow();
            return poolRef.get();
        };
        try {
            reconcilePendingWechatPayments(queryPoolSupplier, checked, failures);
            for (RefundOrderState state : List.of(RefundOrderState.EXECUTING, RefundOrderState.UNKNOWN)) {
                reconcileWechatRefundsInState(state, queryPoolSupplier, checked, failures);
            }
            int abnormalRefunds = countAbnormal();
            if (abnormalRefunds > 0) {
                runtime.log().warn("wechat.refund.abnormal_pending", Map.of("abnormalRefunds", abnormalRefunds));
            }
            return Map.of("checked", checked.get(), "failures", failures.get(), "abnormalRefunds", abnormalRefunds);
        } finally {
            ExecutorService pool = poolRef.getAndSet(null);
            if (pool != null) {
                pool.shutdownNow();
            }
        }
    }

    private void reconcilePendingWechatPayments(
            Supplier<ExecutorService> queryPoolSupplier, AtomicInteger checked, AtomicInteger failures) {
        String afterId = "";
        for (int round = 0; round < MAX_BATCH_ROUNDS; round++) {
            final String cursor = afterId;
            var paymentIds = runtime.uow().readOnly(tx -> tx.findPaymentOrderIdsByChannelAndState(
                    PaymentChannel.WECHAT.name(), PaymentOrderState.PENDING.name(), cursor, BATCH_SIZE));
            JobProgress.advanced();
            if (paymentIds.isEmpty()) {
                break;
            }
            var loaded = runtime.uow().readOnly(tx -> {
                var payments = tx.findAll(PaymentOrder.class, paymentIds);
                var orderIds = payments.values().stream()
                        .filter(payment -> preloadOrders || payment.prepayRequestedAt() == null)
                        .map(PaymentOrder::orderId)
                        .filter(id -> id != null && !id.isBlank())
                        .distinct()
                        .toList();
                var orders = orderIds.isEmpty()
                        ? Map.<String, TradeOrder>of()
                        : tx.findAll(TradeOrder.class, orderIds);
                return Map.entry(payments, orders);
            });
            var targets = new ArrayList<PaymentTarget>(paymentIds.size());
            for (String paymentId : paymentIds) {
                var payment = loaded.getKey().get(paymentId);
                if (payment == null) {
                    continue;
                }
                if (payment.channelEnum() != PaymentChannel.WECHAT
                        || !payment.isPending()
                        || !port.configured(payment.merchantId(), payment.payeeRef())) {
                    continue;
                }
                var order = payment.orderId() == null ? null : loaded.getValue().get(payment.orderId());
                if (order != null
                        && order.stateEnum() == TradeOrderState.PENDING_PAYMENT
                        && payment.prepayRequestedAt() == null) {
                    continue;
                }
                targets.add(new PaymentTarget(payment, order));
            }
            if (!targets.isEmpty()) {
                paymentBatchHandler.handle(targets, queryPoolSupplier, checked, failures);
            }
            if (paymentIds.size() < BATCH_SIZE) {
                break;
            }
            afterId = paymentIds.get(paymentIds.size() - 1);
        }
    }

    private void reconcileWechatRefundsInState(
            RefundOrderState state,
            Supplier<ExecutorService> queryPoolSupplier,
            AtomicInteger checked,
            AtomicInteger failures) {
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
            var targets = new ArrayList<RefundTarget>(refundIds.size());
            for (String refundId : refundIds) {
                var refund = loaded.getKey().get(refundId);
                var payment = refund == null ? null : loaded.getValue().get(refund.paymentId());
                if (payment == null) {
                    continue;
                }
                if (refund.stateEnum() != state
                        || payment.channelEnum() != PaymentChannel.WECHAT
                        || !port.configured(payment.merchantId(), payment.payeeRef())) {
                    continue;
                }
                targets.add(new RefundTarget(refund, payment));
            }
            if (!targets.isEmpty()) {
                refundBatchHandler.handle(targets, queryPoolSupplier, checked, failures);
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
