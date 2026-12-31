package com.yifulu.market.cases.shared;

import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.adapter.port.WechatSubscriptionNotifyPort;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.adapter.repository.ReviewRecordStore;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.operations.model.valobj.WechatSubscriptionTemplate;
import com.yifulu.market.domain.quotation.model.aggregate.Quotation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 标准事件通知与审核留痕记录器：
 * 在业务主事务内直写 {@code inbox_entry} 站内信，并在发货/自提/修正单号事件发生时同步入队
 * {@code wechat_shipping_sync}（零外呼、零中转 {@code outbox_event} 表）；
 * 微信订阅消息通知严禁在数据库事务内同步外呼，活跃事务内统一推迟至 {@code afterCommit} 后异步投递。
 */
@Service
public class DefaultEventJournal implements EventJournal, AutoCloseable {
    private static final int ASYNC_QUEUE_CAPACITY = 256;
    private static final long FALLBACK_AWAIT_TERMINATION_SECONDS = 5L;
    private static final AtomicInteger WORKER_SEQ = new AtomicInteger(1);

    private final Object fallbackExecutorLock = new Object();
    private final CaseRuntime runtime;
    private final ReviewRecordStore reviewRecords;
    private final InboxStore inboxStore;
    private volatile ExecutorService ownedAsyncExecutor;
    private volatile Executor attachedAsyncExecutor;
    private volatile boolean closed;
    private volatile WechatShippingSyncCases wechatShipping;
    private volatile WechatSubscriptionNotifyPort wechatSubscriptionNotifier;

    private record PendingSubscriptionNotification(
            String userId,
            String openId,
            String eventType,
            String targetType,
            String targetId,
            Map<String, String> summary) {}

    public DefaultEventJournal(CaseRuntime runtime) {
        this(
                runtime,
                Objects.requireNonNull(runtime, "runtime").reviewRecordStore(),
                runtime.inboxStore());
    }

    public DefaultEventJournal(CaseRuntime runtime, ReviewRecordStore reviewRecords) {
        this(runtime, reviewRecords, Objects.requireNonNull(runtime, "runtime").inboxStore());
    }

    @Autowired
    public DefaultEventJournal(CaseRuntime runtime, ReviewRecordStore reviewRecords, InboxStore inboxStore) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.reviewRecords = Objects.requireNonNull(reviewRecords, "reviewRecords");
        this.inboxStore = Objects.requireNonNull(inboxStore, "inboxStore");
    }

    public void attachWechatShipping(WechatShippingSyncCases service) {
        this.wechatShipping = service;
    }

    @Override
    public void attachWechatSubscriptionNotifier(WechatSubscriptionNotifyPort notifier) {
        this.wechatSubscriptionNotifier = notifier;
    }

    /** 挂载 Spring 托管执行器或测试确定性执行器；传 {@code null} 时回退至惰性有界自建池。 */
    public void attachAsyncExecutor(Executor executor) {
        this.attachedAsyncExecutor = executor;
    }

    public Executor attachedAsyncExecutor() {
        return this.attachedAsyncExecutor;
    }

    public boolean hasOwnedAsyncExecutor() {
        return this.ownedAsyncExecutor != null;
    }

    private Executor resolveAsyncExecutor() {
        Executor attached = this.attachedAsyncExecutor;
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
            attached = this.attachedAsyncExecutor;
            if (attached != null) {
                return attached;
            }
            if (this.closed) {
                return null;
            }
            if (this.ownedAsyncExecutor == null || this.ownedAsyncExecutor.isShutdown()) {
                this.ownedAsyncExecutor = new ThreadPoolExecutor(
                        1,
                        2,
                        60L,
                        TimeUnit.SECONDS,
                        new ArrayBlockingQueue<>(ASYNC_QUEUE_CAPACITY),
                        runnable -> {
                            Thread thread = new Thread(
                                    runnable, "wechat-subscribe-notify-" + WORKER_SEQ.getAndIncrement());
                            thread.setDaemon(true);
                            return thread;
                        },
                        new ThreadPoolExecutor.AbortPolicy());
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

    @Override
    public void emit(Repository tx, Actor actor, String eventType, Aggregate aggregate) {
        emitInternal(tx, eventType, aggregate.ownerId(), aggregate.merchantId(),
                Aggregate.typeCode(aggregate.getClass()), aggregate.id(), aggregate, null);
    }

    @Override
    public void emitAll(Repository tx, Actor actor, String eventType, List<? extends Aggregate> aggregates) {
        if (aggregates == null || aggregates.isEmpty()) {
            return;
        }
        if (aggregates.size() == 1) {
            emit(tx, actor, eventType, aggregates.get(0));
            return;
        }
        var merchantIds = new LinkedHashSet<String>();
        for (Aggregate aggregate : aggregates) {
            String merchantId = aggregate.merchantId();
            if (merchantId != null && !merchantId.isBlank()) {
                merchantIds.add(merchantId);
            }
        }
        Map<String, Merchant> merchants = merchantIds.isEmpty()
                ? Map.of()
                : tx.findAll(Merchant.class, merchantIds);
        for (Aggregate aggregate : aggregates) {
            emitInternal(tx, eventType, aggregate.ownerId(), aggregate.merchantId(),
                    Aggregate.typeCode(aggregate.getClass()), aggregate.id(), aggregate, merchants);
        }
    }

    @Override
    public void emit(
            Repository tx,
            Actor actor,
            String eventType,
            String ownerId,
            String merchantId,
            String targetType,
            String targetId) {
        emitInternal(tx, eventType, ownerId, merchantId, targetType == null ? "" : targetType, targetId, null, null);
    }

    private void emitInternal(
            Repository tx,
            String eventType,
            String ownerId,
            String merchantId,
            String targetType,
            String targetId,
            Aggregate aggregate,
            Map<String, Merchant> prefetchedMerchants) {
        String safeMerchantId = merchantId == null ? "" : merchantId;
        var recipients = new TreeSet<String>();
        if (ownerId != null && !ownerId.isBlank()) {
            recipients.add(ownerId);
        }
        if (!safeMerchantId.isBlank()) {
            Merchant merchant = prefetchedMerchants != null
                    ? prefetchedMerchants.get(safeMerchantId)
                    : tx.find(Merchant.class, safeMerchantId).orElse(null);
            if (merchant != null) {
                recipients.add(merchant.ownerId());
            }
        }
        String eventId = runtime.id("evt");
        Instant occurredAt = runtime.now();
        for (String user : recipients) {
            String inboxId = runtime.security().hash(eventId + ":" + user);
            inboxStore.appendIfAbsent(new InboxEntry(
                    inboxId, 0, user, safeMerchantId, eventType, targetId, occurredAt));
        }
        WechatShippingSyncCases sync = this.wechatShipping;
        if (sync != null && aggregate instanceof Shipment shipment) {
            sync.enqueueForShipment(tx, eventType, shipment);
        }
        dispatchWechatSubscriptionNotifications(
                tx, eventType, targetType, targetId, safeMerchantId, occurredAt, recipients, aggregate);
    }

    private void dispatchWechatSubscriptionNotifications(
            Repository tx,
            String eventType,
            String targetType,
            String targetId,
            String merchantId,
            Instant occurredAt,
            TreeSet<String> recipients,
            Aggregate aggregate) {
        WechatSubscriptionNotifyPort notifier = this.wechatSubscriptionNotifier;
        if (notifier == null || recipients.isEmpty() || WechatSubscriptionTemplate.resolve(eventType).isEmpty()) {
            return;
        }
        var summary = new LinkedHashMap<String, String>();
        summary.put("eventType", eventType);
        summary.put("merchantId", merchantId);
        summary.put("occurredAt", occurredAt.toString());
        if (aggregate instanceof Shipment shipment) {
            summary.put("orderId", shipment.orderId());
            summary.put("state", shipment.state());
            if (shipment.carrier() != null && !shipment.carrier().isBlank()) {
                summary.put("carrier", shipment.carrier());
            }
            if (shipment.trackingNo() != null && !shipment.trackingNo().isBlank()) {
                summary.put("trackingNo", shipment.trackingNo());
            }
        } else if (aggregate instanceof Quotation quotation) {
            summary.put("lotId", quotation.lotId());
            summary.put("state", quotation.state());
            summary.put("goodsTotalCents", String.valueOf(quotation.goodsTotalCents()));
        } else if (aggregate instanceof AfterSalesCase afterSales) {
            summary.put("orderId", afterSales.orderId());
            summary.put("state", afterSales.state());
        }
        Map<String, String> immutableSummary = Map.copyOf(summary);
        List<PendingSubscriptionNotification> pending = new ArrayList<>(recipients.size());
        for (String userId : recipients) {
            String openId = tx.find(UserAccount.class, userId)
                    .map(UserAccount::openId)
                    .filter(id -> id != null && !id.isBlank())
                    .orElse("");
            pending.add(new PendingSubscriptionNotification(
                    userId, openId, eventType, targetType, targetId, immutableSummary));
        }
        if (pending.isEmpty()) {
            return;
        }
        List<PendingSubscriptionNotification> immutableBatch = List.copyOf(pending);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    dispatchBatchAsync(notifier, immutableBatch);
                }
            });
            return;
        }
        deliverBatch(notifier, immutableBatch);
    }

    private void dispatchBatchAsync(
            WechatSubscriptionNotifyPort notifier, List<PendingSubscriptionNotification> batch) {
        Executor executor = resolveAsyncExecutor();
        if (executor == null) {
            PendingSubscriptionNotification sample = batch.get(0);
            runtime.log().warn("wechat.subscribe.journal_closed", Map.of(
                    "eventType", sample.eventType(),
                    "targetId", sample.targetId() == null ? "" : sample.targetId(),
                    "batchSize", String.valueOf(batch.size())));
            return;
        }
        try {
            executor.execute(() -> deliverBatch(notifier, batch));
        } catch (RejectedExecutionException rejected) {
            PendingSubscriptionNotification sample = batch.get(0);
            runtime.log().warn("wechat.subscribe.queue_full", Map.of(
                    "eventType", sample.eventType(),
                    "targetId", sample.targetId() == null ? "" : sample.targetId(),
                    "batchSize", String.valueOf(batch.size())));
        }
    }

    private void deliverBatch(
            WechatSubscriptionNotifyPort notifier, List<PendingSubscriptionNotification> batch) {
        for (PendingSubscriptionNotification item : batch) {
            try {
                notifier.notifyEvent(
                        item.userId(),
                        item.openId(),
                        item.eventType(),
                        item.targetType(),
                        item.targetId(),
                        item.summary());
            } catch (RuntimeException ex) {
                runtime.log().warn("wechat.subscribe.notify_failed", Map.of(
                        "eventType", item.eventType(),
                        "recipientUserId", item.userId(),
                        "targetId", item.targetId() == null ? "" : item.targetId(),
                        "error", ex.getClass().getSimpleName()));
            }
        }
    }

    @Override
    public void recordReview(
            Repository tx,
            Actor reviewer,
            String merchantId,
            String targetType,
            String targetId,
            long targetVersion,
            String decision,
            String reason,
            Object snapshot) {
        reviewRecords.append(new ReviewRecord(
                runtime.id("rev"),
                0,
                reviewer.userId(),
                merchantId,
                targetType,
                targetId,
                targetVersion,
                decision,
                reason,
                runtime.codec().encode(snapshot),
                runtime.now()));
    }
}
