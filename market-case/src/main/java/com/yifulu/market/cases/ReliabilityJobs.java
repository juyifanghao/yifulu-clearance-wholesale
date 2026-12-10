package com.yifulu.market.cases;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.operations.model.aggregate.InboxEntry;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.shared.Repository;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.types.BusinessException;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
/** 可信调度器入口，不接受客户端操作者伪造。持久化本地通知，不冒充已集成 MQ。 */
public final class ReliabilityJobs {
    public static final String LEASE_DISPATCH = "job:dispatch";
    public static final String LEASE_EXPIRE = "job:expire";

    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final PaymentCases payments;
    private final InboxStore inboxStore;
    private final Consumer<OutboxEvent> beforeDelivery;
    private final JobLeaseCoordinator leaseCoordinator;
    private final Duration leaseTtl;
    private WechatShippingSyncCases wechatShipping;

    public void attachWechatShipping(WechatShippingSyncCases service) {
        this.wechatShipping = service;
    }

    private static final Actor SYSTEM = new Actor("system-scheduler");

    public ReliabilityJobs(CaseSupport caseSupport, PaymentCases payments) {
        this(caseSupport, payments, ignoredEvent -> {
        });
    }

    public ReliabilityJobs(CaseSupport caseSupport, PaymentCases payments, Consumer<OutboxEvent> beforeDelivery) {
        this(caseSupport, caseSupport, payments, beforeDelivery);
    }

    public ReliabilityJobs(EventJournal eventJournal, CaseRuntime runtime, PaymentCases payments) {
        this(eventJournal, runtime, payments, ignoredEvent -> {
        });
    }

    public ReliabilityJobs(
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            InboxStore inboxStore) {
        this(eventJournal, runtime, payments, inboxStore, ignoredEvent -> {
        }, JobLeaseCoordinator.DEFAULT_TTL);
    }

    public ReliabilityJobs(
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            Consumer<OutboxEvent> beforeDelivery) {
        this(eventJournal, runtime, payments, beforeDelivery, JobLeaseCoordinator.DEFAULT_TTL);
    }

    public ReliabilityJobs(
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            Consumer<OutboxEvent> beforeDelivery,
            Duration leaseTtl) {
        this(eventJournal, runtime, payments, Objects.requireNonNull(runtime, "runtime").inboxStore(),
                beforeDelivery, leaseTtl);
    }

    public ReliabilityJobs(
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            InboxStore inboxStore,
            Consumer<OutboxEvent> beforeDelivery,
            Duration leaseTtl) {
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.payments = payments;
        this.inboxStore = Objects.requireNonNull(inboxStore, "inboxStore");
        this.beforeDelivery = beforeDelivery;
        this.leaseCoordinator = new JobLeaseCoordinator(this.runtime);
        this.leaseTtl = Objects.requireNonNull(leaseTtl, "leaseTtl");
    }

    public synchronized int dispatch() {
        var delivered = new AtomicInteger();
        try {
            return leaseCoordinator.tryRunWithLease(
                    LEASE_DISPATCH, leaseTtl, () -> dispatchUnderLease(delivered), () -> 0);
        } catch (LeaseLostException lost) {
            runtime.log().warn("job.dispatch.lease_lost", Map.of(
                    "lease", lost.leaseName(),
                    "holder", lost.holderToken(),
                    "deliveredBeforeLoss", delivered.get()));
            return delivered.get();
        }
    }

    private int dispatchUnderLease(AtomicInteger delivered) {
        var now = runtime.now();
        var ids = new ArrayList<String>();
        for (OutboxEventState state : List.of(OutboxEventState.NEW, OutboxEventState.DEAD)) {
            // DEAD belongs to the local transactional inbox/outbox only. Its retry cannot call a channel.
            var rows = JobScan.due(runtime.uow(), OutboxEvent.class, state.name(), now, OutboxEvent::nextAttemptAt,
                    state.isNew() ? 100 : 10, 500);
            rows.forEach(row -> ids.add(row.id()));
        }
        for (String id : ids) {
            JobProgress.advanced();
            try {
                boolean sent = runtime.uow().transact(tx -> {
                    var outboxEvent = tx.getForUpdate(OutboxEvent.class, id);
                    if (!outboxEvent.isDeliverable()
                            || outboxEvent.nextAttemptAt().isAfter(runtime.now()))
                        return false;
                    beforeDelivery.accept(outboxEvent);
                    var recipients = new TreeSet<String>();
                    String buyer = outboxEvent.payload().getOrDefault("ownerId", "");
                    if (!buyer.isBlank())
                        recipients.add(buyer);
                    if (!outboxEvent.merchantId().isBlank())
                        tx.find(Merchant.class, outboxEvent.merchantId())
                                .ifPresent(merchant -> recipients.add(merchant.ownerId()));
                    for (String user : recipients) {
                        String inboxId = runtime.security().hash(outboxEvent.id() + ":" + user);
                        inboxStore.appendIfAbsent(new InboxEntry(
                                inboxId, 0, user, outboxEvent.merchantId(), outboxEvent.eventType(),
                                outboxEvent.aggregateId(), outboxEvent.occurredAt()));
                    }
                    if (wechatShipping != null)
                        wechatShipping.enqueueFromOutbox(tx, outboxEvent);
                    tx.save(outboxEvent.sent(), outboxEvent.version());
                    return true;
                });
                if (sent)
                    delivered.incrementAndGet();
            } catch (LeaseLostException lost) {
                throw lost;
            } catch (RuntimeException error) {
                if (error instanceof BusinessException conflict && JobLeaseCoordinator.isLeaseContention(conflict)) {
                    runtime.log().warn("job.outbox.delivery_contended", Map.of("outboxEventId", id), conflict);
                    continue;
                }
                runtime.log().error("job.outbox.delivery_failed", Map.of("outboxEventId", id), error);
                try {
                    runtime.uow().transact(tx -> {
                        OutboxEvent lockedEvent = tx.getForUpdate(OutboxEvent.class, id);
                        if (lockedEvent.isDeliverable() && !lockedEvent.nextAttemptAt().isAfter(runtime.now()))
                            tx.save(lockedEvent.failed(runtime.now()), lockedEvent.version());
                        return null;
                    });
                } catch (RuntimeException markError) {
                    runtime.log().error("job.outbox.mark_failed_error", Map.of("outboxEventId", id), markError);
                }
            }
        }
        return delivered.get();
    }

    public synchronized int expire() {
        var changed = new AtomicInteger();
        try {
            return leaseCoordinator.tryRunWithLease(
                    LEASE_EXPIRE, leaseTtl, () -> expireUnderLease(changed), () -> 0);
        } catch (LeaseLostException lost) {
            runtime.log().warn("job.expire.lease_lost", Map.of(
                    "lease", lost.leaseName(),
                    "holder", lost.holderToken(),
                    "changedBeforeLoss", changed.get()));
            return changed.get();
        }
    }

    private int expireUnderLease(AtomicInteger changed) {
        for (TradeOrderState targetState : List.of(TradeOrderState.PENDING_PAYMENT, TradeOrderState.CLOSING)) {
            expireOrdersInState(targetState, changed);
        }
        expireOperationalTimeouts(changed.get());
        return changed.get();
    }

    private void expireOrdersInState(TradeOrderState targetState, AtomicInteger changed) {
        String cursor = null;
        do {
            final String after = cursor;
            var page = runtime.uow().readOnly(tx -> tx.query(TradeOrder.class,
                    new Repository.Query(null, null, targetState.name(), after, 100)));
            JobProgress.advanced();
            var ids = page.stream().filter(tradeOrder -> runtime.now().isAfter(tradeOrder.expiresAt()))
                    .map(TradeOrder::id).toList();
            for (String id : ids) {
                JobProgress.advanced();
                if (tryExpireOrder(id, targetState)) {
                    changed.incrementAndGet();
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
    }

    private boolean tryExpireOrder(String orderId, TradeOrderState targetState) {
        try {
            return runtime.uow().transact(tx -> expireOrderInTransaction(tx, orderId, targetState));
        } catch (LeaseLostException lost) {
            throw lost;
        } catch (RuntimeException error) {
            runtime.log().error("job.expire.order_failed", Map.of("orderId", orderId), error);
            return false;
        }
    }

    private boolean expireOrderInTransaction(Repository tx, String orderId, TradeOrderState targetState) {
        TradeOrder order = tx.getForUpdate(TradeOrder.class, orderId);
        if (order.stateEnum() != targetState || !runtime.now().isAfter(order.expiresAt())) {
            return false;
        }
        var existingPayment = tx.findForUpdate(PaymentOrder.class, "pay_" + order.id());
        if (existingPayment.isEmpty() || existingPayment.get().isClosed()) {
            payments.cancelAndRelease(tx, SYSTEM, order);
            return true;
        }
        PaymentOrder payment = existingPayment.get();
        if (!payment.isPending()) {
            return false;
        }
        if (canAutoClosePendingPayment(tx, payment)) {
            tx.save(payment.close(), payment.version());
            payments.cancelAndRelease(tx, SYSTEM, order);
            return true;
        }
        if (targetState == TradeOrderState.PENDING_PAYMENT) {
            TradeOrder closing = order.closing();
            tx.save(closing, order.version());
            eventJournal.emit(tx, SYSTEM, OutboxEventType.ORDER_CLOSE_REQUESTED, closing);
            return true;
        }
        return false;
    }

    private boolean canAutoClosePendingPayment(Repository tx, PaymentOrder payment) {
        if (payment.isTest() && !runtime.settings().liveMode()) {
            return true;
        }
        return payment.isBank() && !payments.hasSubmittedVoucher(tx, payment);
    }
    private int expireAfterSales(AfterSalesState targetState) {
        int transitioned = 0;
        String afterId = null;
        do {
            final String after = afterId;
            var page = runtime.uow().readOnly(
                    tx -> tx.query(AfterSalesCase.class,
                            new Repository.Query(null, null, targetState.name(), after, 100)));
            JobProgress.advanced();
            var ids = page.stream()
                    .filter(afterSalesCase -> afterSalesCase.windowExpired(runtime.now()))
                    .map(AfterSalesCase::id)
                    .toList();
            for (String id : ids) {
                JobProgress.advanced();
                if (tryExpireAfterSales(id, targetState)) {
                    transitioned++;
                }
            }
            afterId = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (afterId != null);
        return transitioned;
    }

    private boolean tryExpireAfterSales(String afterSalesId, AfterSalesState targetState) {
        try {
            return runtime.uow().transact(tx -> expireAfterSalesInTransaction(tx, afterSalesId, targetState));
        } catch (LeaseLostException lost) {
            throw lost;
        } catch (RuntimeException error) {
            runtime.log().error("job.expire.aftersales_failed", Map.of("afterSalesId", afterSalesId), error);
            return false;
        }
    }

    private boolean expireAfterSalesInTransaction(Repository tx, String afterSalesId, AfterSalesState targetState) {
        var peek = tx.get(AfterSalesCase.class, afterSalesId);
        var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
        var afterSalesCase = tx.getForUpdate(AfterSalesCase.class, afterSalesId);
        Instant now = runtime.now();
        if (afterSalesCase.stateEnum() != targetState || !afterSalesCase.windowExpired(now)) {
            return false;
        }
        if (targetState == AfterSalesState.APPLIED) {
            var entry = AfterSalesCase.TimelineEntry.of(
                    now,
                    SYSTEM.userId(),
                    AfterSalesActorRole.SYSTEM,
                    AfterSalesTimelineAction.BUYER_DISPUTED,
                    AfterSalesState.DISPUTED,
                    REVIEW_TIMEOUT_ESCALATION_NOTE);
            var escalated = afterSalesCase.escalateReviewTimeout(REVIEW_TIMEOUT_ESCALATION_NOTE, entry);
            tx.save(escalated, afterSalesCase.version());
            eventJournal.emit(tx, SYSTEM, OutboxEventType.TRADE_DISPUTE_OPENED, escalated);
            return true;
        }
        tx.save(order.budget(order.refundBudget().release(afterSalesCase.allocation())), order.version());
        var entry = AfterSalesCase.TimelineEntry.of(
                now,
                SYSTEM.userId(),
                AfterSalesActorRole.SYSTEM,
                targetState == AfterSalesState.REJECTED
                        ? AfterSalesTimelineAction.APPEAL_TIMEOUT_CLOSED
                        : AfterSalesTimelineAction.RETURN_TIMEOUT_CLOSED,
                AfterSalesState.CLOSED,
                targetState == AfterSalesState.REJECTED
                        ? "申诉期届满自动关闭并释放退款预算"
                        : "同意退货后七天未寄回，关闭售后并释放退款预算");
        var closed = afterSalesCase.withdraw(entry);
        tx.save(closed, afterSalesCase.version());
        eventJournal.emit(tx, SYSTEM, OutboxEventType.AFTER_SALES_CLOSED, closed);
        return true;
    }

    private int autoConfirmExpressShipments(ShipmentState targetState) {
        int confirmed = 0;
        String afterId = null;
        do {
            final String after = afterId;
            var page = runtime.uow().readOnly(
                    tx -> tx.query(Shipment.class,
                            new Repository.Query(null, null, targetState.name(), after, 100)));
            JobProgress.advanced();
            Instant now = runtime.now();
            var ids = page.stream()
                    .filter(shipment -> shipment.method() == DeliveryMethod.SHIP
                            && (shipment.shippedAt() == null
                                    || shipment.autoConfirmReceiptDue(now, null, expressAutoConfirmAfter)))
                    .map(Shipment::id)
                    .toList();
            for (String id : ids) {
                JobProgress.advanced();
                if (tryAutoConfirmExpressShipment(id, targetState)) {
                    confirmed++;
                }
            }
            afterId = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (afterId != null);
        return confirmed;
    }

    private boolean tryAutoConfirmExpressShipment(String shipmentId, ShipmentState targetState) {
        try {
            return runtime.uow().transact(tx -> autoConfirmExpressShipmentInTransaction(tx, shipmentId, targetState));
        } catch (LeaseLostException lost) {
            throw lost;
        } catch (RuntimeException error) {
            runtime.log().error("job.expire.shipment_autoconfirm_failed", Map.of("shipmentId", shipmentId), error);
            return false;
        }
    }

    private boolean autoConfirmExpressShipmentInTransaction(
            Repository tx, String shipmentId, ShipmentState targetState) {
        var peek = tx.get(Shipment.class, shipmentId);
        var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
        var shipment = tx.getForUpdate(Shipment.class, shipmentId);
        Instant now = runtime.now();
        if (shipment.stateEnum() != targetState
                || !shipment.autoConfirmReceiptDue(now, order.createdAt(), expressAutoConfirmAfter)) {
            return false;
        }
        if (order.stateEnum() != TradeOrderState.ACTIVE
                || !order.isPaid()
                || order.refundBudget().held() > 0
                || !order.refundBudget().pendingAttribution().isEmpty()
                || !AfterSalesCases.listOpenCasesForOrder(tx, order).isEmpty()) {
            return false;
        }
        Shipment updated = FulfillmentCases.applyExpressReceipt(
                tx, eventJournal, SYSTEM, order, shipment, shipment.fullReceivableCumulative());
        return updated != shipment;
    }

    private int expireReadyPickups() {
        int expiredCount = 0;
        String afterId = null;
        do {
            final String after = afterId;
            var page = runtime.uow().readOnly(
                    tx -> tx.query(Shipment.class,
                            new Repository.Query(null, null, ShipmentState.READY.name(), after, 100)));
            JobProgress.advanced();
            Instant now = runtime.now();
            var ids = page.stream()
                    .filter(shipment -> shipment.pickupExpired(now))
                    .map(Shipment::id)
                    .toList();
            for (String id : ids) {
                JobProgress.advanced();
                if (tryExpireReadyPickup(id)) {
                    expiredCount++;
                }
            }
            afterId = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (afterId != null);
        return expiredCount;
    }

    private boolean tryExpireReadyPickup(String shipmentId) {
        try {
            return runtime.uow().transact(tx -> expireReadyPickupInTransaction(tx, shipmentId));
        } catch (LeaseLostException lost) {
            throw lost;
        } catch (RuntimeException error) {
            runtime.log().error("job.expire.pickup_failed", Map.of("shipmentId", shipmentId), error);
            return false;
        }
    }

    private boolean expireReadyPickupInTransaction(Repository tx, String shipmentId) {
        var peek = tx.get(Shipment.class, shipmentId);
        var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
        var shipment = tx.getForUpdate(Shipment.class, shipmentId);
        Instant now = runtime.now();
        if (shipment.stateEnum() != ShipmentState.READY || !shipment.pickupExpired(now)) {
            return false;
        }
        if (order.stateEnum() != TradeOrderState.ACTIVE
                || !order.isPaid()
                || order.refundBudget().held() > 0
                || !order.refundBudget().pendingAttribution().isEmpty()
                || !AfterSalesCases.listOpenCasesForOrder(tx, order).isEmpty()) {
            return false;
        }
        var outstanding = shipment.outstandingPickupQuantities();
        Shipment expired = shipment.expirePickup(now);
        TradeOrder updatedOrder = order.releaseExpiredPickup(outstanding);
        if (updatedOrder != order) {
            tx.save(updatedOrder, order.version());
        }
        tx.save(expired, shipment.version());
        eventJournal.emit(tx, SYSTEM,
                expired.isCancelled() ? OutboxEventType.PICKUP_CANCELLED : OutboxEventType.GOODS_RECEIVED,
                expired);
        return true;
    }

    private static final String REVIEW_TIMEOUT_ESCALATION_NOTE = "商家审核超时未处理，系统自动升级平台仲裁";
    private volatile Duration expressAutoConfirmAfter = Shipment.DEFAULT_AUTO_CONFIRM_RECEIPT_AFTER;

    public ReliabilityJobs withExpressAutoConfirmAfter(Duration timeout) {
        Objects.requireNonNull(timeout, "timeout");
        if (timeout.isNegative() || timeout.isZero()) {
            throw new IllegalArgumentException("expressAutoConfirmAfter must be positive");
        }
        this.expressAutoConfirmAfter = timeout;
        return this;
    }

    private void expireOperationalTimeouts(int ordersExpired) {
        int afterSalesChanged = 0;
        for (AfterSalesState targetState : List.of(
                AfterSalesState.APPLIED, AfterSalesState.REJECTED, AfterSalesState.RETURN_REQUIRED)) {
            afterSalesChanged += expireAfterSales(targetState);
        }
        int shipmentsAutoConfirmed = 0;
        for (ShipmentState targetState : List.of(ShipmentState.SHIPPED, ShipmentState.PARTIALLY_RECEIVED)) {
            shipmentsAutoConfirmed += autoConfirmExpressShipments(targetState);
        }
        int pickupsExpired = expireReadyPickups();
        if (afterSalesChanged > 0 || shipmentsAutoConfirmed > 0 || pickupsExpired > 0) {
            runtime.log().info("job.expire.summary", Map.of(
                    "ordersExpired", ordersExpired,
                    "afterSalesTransitioned", afterSalesChanged,
                    "shipmentsAutoConfirmed", shipmentsAutoConfirmed,
                    "pickupsExpired", pickupsExpired));
        }
    }
}
