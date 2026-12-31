package com.yifulu.market.cases.payment;

import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.JobLeaseCoordinator;
import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;

public final class WechatCompensationJob implements AutoCloseable {
    public static final String LEASE_WECHAT_SWEEP = "job:wechat.sweep";
    private static final int BATCH_SIZE = 50;
    private static final int MAX_BATCH_ROUNDS = 20;
    static final int QUERY_POOL_SIZE = 4;
    static final int FALLBACK_QUEUE_CAPACITY = 64;
    private static final long FALLBACK_AWAIT_TERMINATION_SECONDS = 5L;
    private static final AtomicInteger FALLBACK_WORKER_SEQ = new AtomicInteger(1);

    record PaymentTarget(PaymentOrder payment, TradeOrder order) {}

    record RefundTarget(RefundOrder refund, PaymentOrder payment) {}

    @FunctionalInterface
    interface QueryPrefetcher {
        <T, R> Map<String, R> prefetch(
                List<T> targets,
                Function<T, String> keyExtractor,
                Function<T, R> queryAction);
    }

    @FunctionalInterface
    interface BatchHandler<T> {
        void handle(
                List<T> batch,
                QueryPrefetcher queryPrefetcher,
                AtomicInteger checked,
                AtomicInteger failures);
    }

    private final ReentrantLock sweepLock = new ReentrantLock();
    private final Object fallbackExecutorLock = new Object();
    private final CaseRuntime runtime;
    private final WechatPayPort port;
    private final BatchHandler<PaymentTarget> paymentBatchHandler;
    private final BatchHandler<RefundTarget> refundBatchHandler;
    private final boolean preloadOrders;
    private final JobLeaseCoordinator leaseCoordinator;
    private final Duration leaseTtl;
    private volatile Executor attachedQueryExecutor;
    private volatile ExecutorService ownedAsyncExecutor;
    private volatile boolean closed;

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

    /** 挂载 Spring 托管共享查单线程池（或单测执行器）；传 {@code null} 时回退至惰性有界自建池。 */
    public void attachQueryExecutor(Executor executor) {
        this.attachedQueryExecutor = executor;
    }

    public Executor attachedQueryExecutor() {
        return this.attachedQueryExecutor;
    }

    public boolean hasOwnedAsyncExecutor() {
        return this.ownedAsyncExecutor != null;
    }

    private Executor resolveQueryExecutor() {
        Executor attached = this.attachedQueryExecutor;
        if (attached != null) {
            return attached;
        }
        if (this.closed) {
            return null;
        }
        ExecutorService fallback = this.ownedAsyncExecutor;
        if (fallback != null && !fallback.isShutdown()) {
            return fallback;
        }
        synchronized (this.fallbackExecutorLock) {
            attached = this.attachedQueryExecutor;
            if (attached != null) {
                return attached;
            }
            if (this.closed) {
                return null;
            }
            if (this.ownedAsyncExecutor == null || this.ownedAsyncExecutor.isShutdown()) {
                var pool = new ThreadPoolExecutor(
                        QUERY_POOL_SIZE,
                        QUERY_POOL_SIZE,
                        60L,
                        TimeUnit.SECONDS,
                        new ArrayBlockingQueue<>(FALLBACK_QUEUE_CAPACITY),
                        runnable -> {
                            Thread thread = new Thread(
                                    runnable,
                                    "wechat-reconcile-query-" + FALLBACK_WORKER_SEQ.getAndIncrement());
                            thread.setDaemon(true);
                            return thread;
                        },
                        new ThreadPoolExecutor.AbortPolicy());
                pool.allowCoreThreadTimeOut(true);
                this.ownedAsyncExecutor = pool;
            }
            return this.ownedAsyncExecutor;
        }
    }

    @Override
    public void close() {
        ExecutorService fallback;
        synchronized (this.fallbackExecutorLock) {
            this.closed = true;
            fallback = this.ownedAsyncExecutor;
            if (fallback != null) {
                fallback.shutdown();
            }
        }
        if (fallback == null) {
            return;
        }
        try {
            if (!fallback.awaitTermination(FALLBACK_AWAIT_TERMINATION_SECONDS, TimeUnit.SECONDS)) {
                fallback.shutdownNow();
            }
        } catch (InterruptedException interrupted) {
            fallback.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }

    private static BatchHandler<PaymentTarget> defaultPaymentBatchHandler(
            CaseRuntime runtime, Consumer<PaymentOrder> reconcilePayment) {
        return (batch, queryPrefetcher, checked, failures) -> {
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
        return (batch, queryPrefetcher, checked, failures) -> {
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

    private static final class SweepInterruptedException extends RuntimeException {
        private SweepInterruptedException(InterruptedException cause) {
            super("WeChat compensation sweep interrupted", cause);
        }
    }

    <T, R> Map<String, R> prefetchBatch(
            List<T> targets,
            Function<T, String> keyExtractor,
            Function<T, R> queryAction) {
        if (targets.isEmpty()) {
            return Map.of();
        }
        if (targets.size() == 1 && this.attachedQueryExecutor == null) {
            T single = targets.get(0);
            var singleResult = new LinkedHashMap<String, R>(1);
            singleResult.put(keyExtractor.apply(single), queryAction.apply(single));
            JobProgress.advanced();
            return singleResult;
        }
        Executor executor = resolveQueryExecutor();
        if (executor == null) {
            var closedFallbackResults = new LinkedHashMap<String, R>(targets.size());
            for (T target : targets) {
                closedFallbackResults.put(keyExtractor.apply(target), queryAction.apply(target));
                JobProgress.advanced();
            }
            return closedFallbackResults;
        }
        int total = targets.size();
        int initialWindow = Math.min(total, QUERY_POOL_SIZE);
        var submitted = new ArrayList<CompletableFuture<R>>(total);
        var rejectedCount = new AtomicInteger();
        var results = new LinkedHashMap<String, R>(total);
        try {
            for (int i = 0; i < initialWindow; i++) {
                submitted.add(trySubmitQuery(executor, targets.get(i), queryAction, rejectedCount));
            }
            int nextToSubmit = initialWindow;
            for (int i = 0; i < total; i++) {
                T target = targets.get(i);
                CompletableFuture<R> future = submitted.get(i);
                R outcome = future != null ? awaitQueryFuture(future) : queryAction.apply(target);
                results.put(keyExtractor.apply(target), outcome);
                JobProgress.advanced();
                if (nextToSubmit < total) {
                    submitted.add(trySubmitQuery(
                            executor, targets.get(nextToSubmit), queryAction, rejectedCount));
                    nextToSubmit++;
                }
            }
            return results;
        } finally {
            for (CompletableFuture<R> future : submitted) {
                if (future != null && !future.isDone()) {
                    future.cancel(false);
                }
            }
            if (rejectedCount.get() > 0) {
                runtime.log().warn(
                        "job.wechat_reconcile.query_queue_full",
                        Map.of(
                                "rejectedCount", rejectedCount.get(),
                                "batchSize", total,
                                "fallback", "caller_thread"));
            }
        }
    }

    private static <T, R> CompletableFuture<R> trySubmitQuery(
            Executor executor,
            T target,
            Function<T, R> queryAction,
            AtomicInteger rejectedCount) {
        try {
            return CompletableFuture.supplyAsync(() -> queryAction.apply(target), executor);
        } catch (RejectedExecutionException rejected) {
            rejectedCount.incrementAndGet();
            return null;
        }
    }

    private static <R> R awaitQueryFuture(CompletableFuture<R> future) {
        try {
            return future.get();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new SweepInterruptedException(interrupted);
        } catch (ExecutionException ee) {
            Throwable cause = ee.getCause();
            if (cause instanceof LeaseLostException lost) {
                throw lost;
            }
            if (cause instanceof RuntimeException runtimeEx) {
                throw runtimeEx;
            }
            if (cause instanceof Error err) {
                throw err;
            }
            throw new IllegalStateException("Unexpected checked exception in WeChat query task", cause);
        }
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
        } catch (SweepInterruptedException interrupted) {
            Thread.currentThread().interrupt();
            runtime.log().warn("job.wechat_reconcile.interrupted", Map.of(
                    "checkedBeforeInterrupt", checked.get(),
                    "failuresBeforeInterrupt", failures.get()));
            return Map.of("checked", checked.get(), "failures", failures.get(), "abnormalRefunds", 0);
        } finally {
            sweepLock.unlock();
        }
    }

    private Map<String, Integer> reconcileDue(AtomicInteger checked, AtomicInteger failures) {
        QueryPrefetcher queryPrefetcher = this::prefetchBatch;
        reconcilePendingWechatPayments(queryPrefetcher, checked, failures);
        for (RefundOrderState state : List.of(RefundOrderState.EXECUTING, RefundOrderState.UNKNOWN)) {
            reconcileWechatRefundsInState(state, queryPrefetcher, checked, failures);
        }
        int abnormalRefunds = countAbnormal();
        if (abnormalRefunds > 0) {
            runtime.log().warn("wechat.refund.abnormal_pending", Map.of("abnormalRefunds", abnormalRefunds));
        }
        return Map.of("checked", checked.get(), "failures", failures.get(), "abnormalRefunds", abnormalRefunds);
    }

    private void reconcilePendingWechatPayments(
            QueryPrefetcher queryPrefetcher, AtomicInteger checked, AtomicInteger failures) {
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
                paymentBatchHandler.handle(targets, queryPrefetcher, checked, failures);
            }
            if (paymentIds.size() < BATCH_SIZE) {
                break;
            }
            afterId = paymentIds.get(paymentIds.size() - 1);
        }
    }

    private void reconcileWechatRefundsInState(
            RefundOrderState state,
            QueryPrefetcher queryPrefetcher,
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
                refundBatchHandler.handle(targets, queryPrefetcher, checked, failures);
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
