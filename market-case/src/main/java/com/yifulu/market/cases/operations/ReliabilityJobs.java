package com.yifulu.market.cases.operations;
import com.yifulu.market.cases.aftersales.AfterSalesCases;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.cases.payment.PaymentCases;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.JobLeaseCoordinator;
import com.yifulu.market.cases.shared.JobProgress;
import com.yifulu.market.cases.shared.LeaseLostException;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.operations.adapter.repository.InboxStore;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.CacheManager;
import org.springframework.stereotype.Service;

/** 可信调度器入口，不接受客户端操作者伪造。站内信与微信发货同步入队均在主业务事务内直写完成，本调度器基于复合索引直查到期主键执行超时关单与履约/售后自动推进。 */
@Service
public class ReliabilityJobs {
    public static final String LEASE_DISPATCH = "job:dispatch";
    public static final String LEASE_EXPIRE = "job:expire";
    private static final int DUE_BATCH_SIZE = 200;
    private static final int MAX_BATCH_ROUNDS = 50;

    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final PaymentCases payments;
    private final JobLeaseCoordinator leaseCoordinator;
    private final Duration leaseTtl;
    private volatile CacheManager cacheManager;

    public void attachWechatShipping(WechatShippingSyncCases service) {
        eventJournal.attachWechatShipping(service);
    }

    @Autowired(required = false)
    public void setCacheManager(CacheManager cacheManager) {
        this.cacheManager = cacheManager;
    }

    private static final Actor SYSTEM = new Actor("system-scheduler");

    public ReliabilityJobs(CaseSupport caseSupport, PaymentCases payments) {
        this(caseSupport, caseSupport, payments, JobLeaseCoordinator.DEFAULT_TTL);
    }

    public ReliabilityJobs(EventJournal eventJournal, CaseRuntime runtime, PaymentCases payments) {
        this(eventJournal, runtime, payments, JobLeaseCoordinator.DEFAULT_TTL);
    }

    @Autowired
    public ReliabilityJobs(
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            InboxStore ignoredInboxStore) {
        this(eventJournal, runtime, payments, JobLeaseCoordinator.DEFAULT_TTL);
    }

    public ReliabilityJobs(
            EventJournal eventJournal,
            CaseRuntime runtime,
            PaymentCases payments,
            Duration leaseTtl) {
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.payments = payments;
        this.leaseCoordinator = new JobLeaseCoordinator(this.runtime);
        this.leaseTtl = Objects.requireNonNull(leaseTtl, "leaseTtl");
    }

    /** 站内信与微信发货同步已在主业务事务内直写完成，无中转 outbox_event 待派发。 */
    public synchronized int dispatch() {
        JobProgress.advanced();
        return 0;
    }

    public synchronized int expire() {
        var changed = new AtomicInteger();
        int expired = 0;
        try {
            expired = leaseCoordinator.tryRunWithLease(
                    LEASE_EXPIRE, leaseTtl, () -> expireUnderLease(changed), () -> 0);
            return expired;
        } catch (LeaseLostException lost) {
            expired = changed.get();
            runtime.log().warn("job.expire.lease_lost", Map.of(
                    "lease", lost.leaseName(),
                    "holder", lost.holderToken(),
                    "changedBeforeLoss", expired));
            return expired;
        } finally {
            if (expired > 0 || changed.get() > 0) {
                MarketCacheNames.evictAfterBackgroundExpiry(cacheManager);
            }
        }
    }

    private int expireUnderLease(AtomicInteger changed) {
        for (TradeOrderState targetState : List.of(
                TradeOrderState.AWAITING_FREIGHT_QUOTE,
                TradeOrderState.AWAITING_FREIGHT_CONFIRM,
                TradeOrderState.PENDING_PAYMENT,
                TradeOrderState.CLOSING)) {
            expireOrdersInState(targetState, changed);
        }
        expireOperationalTimeouts(changed.get());
        return changed.get();
    }

    private record DueBatch(List<String> actionableIds, int fetchedCount, String tailId, Instant lastTime) {}

    private void expireOrdersInState(TradeOrderState targetState, AtomicInteger changed) {
        Set<String> seen = new HashSet<>();
        Instant afterTime = null;
        String afterId = null;
        for (int round = 0; round < MAX_BATCH_ROUNDS; round++) {
            Instant cTime = afterTime;
            String cId = afterId;
            var batch = runtime.uow().readOnly(tx -> {
                Instant now = runtime.now();
                var due = tx.findDueTradeOrderIds(targetState.name(), now, cTime, cId, DUE_BATCH_SIZE);
                if (due.isEmpty()) {
                    return new DueBatch(List.of(), 0, null, null);
                }
                var ordersById = tx.findAll(TradeOrder.class, due);
                var payIds = due.stream().map(id -> "pay_" + id).toList();
                var paymentsById = tx.findAll(PaymentOrder.class, payIds);
                var actionable = new ArrayList<String>(due.size());
                for (String id : due) {
                    var order = ordersById.get(id);
                    if (order == null || order.stateEnum() != targetState || !now.isAfter(order.expiresAt())) {
                        continue;
                    }
                    var payment = paymentsById.get("pay_" + id);
                    if (payment != null && !payment.isClosed()) {
                        if (!payment.isPending()) {
                            continue;
                        }
                        if (targetState == TradeOrderState.CLOSING && !canAutoClosePendingPayment(tx, payment)) {
                            continue;
                        }
                    }
                    actionable.add(id);
                }
                String tailId = due.get(due.size() - 1);
                Instant lastTime = due.size() < DUE_BATCH_SIZE
                        ? null
                        : ordersById.containsKey(tailId) ? ordersById.get(tailId).expiresAt() : null;
                return new DueBatch(actionable, due.size(), tailId, lastTime);
            });
            JobProgress.advanced();
            if (batch.fetchedCount() == 0) {
                break;
            }
            int progressed = 0;
            for (String id : batch.actionableIds()) {
                if (!seen.add(id)) {
                    continue;
                }
                JobProgress.advanced();
                if (tryExpireOrder(id, targetState)) {
                    changed.incrementAndGet();
                    progressed++;
                }
            }
            if (batch.fetchedCount() < DUE_BATCH_SIZE || (batch.lastTime() == null && progressed == 0)) {
                break;
            }
            if (batch.lastTime() != null) {
                afterTime = batch.lastTime();
                afterId = batch.tailId();
            }
        }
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

    private boolean canAutoClosePendingPayment(ReadRepository tx, PaymentOrder payment) {
        if (payment.isTest() && !runtime.settings().liveMode()) {
            return true;
        }
        return payment.isBank() && !payments.hasSubmittedVoucher(tx, payment);
    }

    private int expireAfterSales(AfterSalesState targetState) {
        int transitioned = 0;
        Set<String> seen = new HashSet<>();
        Instant afterTime = null;
        String afterId = null;
        for (int round = 0; round < MAX_BATCH_ROUNDS; round++) {
            Instant cTime = afterTime;
            String cId = afterId;
            var batch = runtime.uow().readOnly(tx -> {
                Instant now = runtime.now();
                var due = tx.findDueAfterSalesCaseIds(targetState.name(), now, cTime, cId, DUE_BATCH_SIZE);
                if (due.isEmpty()) {
                    return new DueBatch(List.of(), 0, null, null);
                }
                var casesById = tx.findAll(AfterSalesCase.class, due);
                var actionable = new ArrayList<String>(due.size());
                for (String id : due) {
                    var afterSalesCase = casesById.get(id);
                    if (afterSalesCase != null
                            && afterSalesCase.stateEnum() == targetState
                            && afterSalesCase.windowExpired(now)) {
                        actionable.add(id);
                    }
                }
                String tailId = due.get(due.size() - 1);
                Instant lastTime = due.size() < DUE_BATCH_SIZE
                        ? null
                        : casesById.containsKey(tailId) ? casesById.get(tailId).reviewDeadline() : null;
                return new DueBatch(actionable, due.size(), tailId, lastTime);
            });
            JobProgress.advanced();
            if (batch.fetchedCount() == 0) {
                break;
            }
            int progressed = 0;
            for (String id : batch.actionableIds()) {
                if (!seen.add(id)) {
                    continue;
                }
                JobProgress.advanced();
                if (tryExpireAfterSales(id, targetState)) {
                    transitioned++;
                    progressed++;
                }
            }
            if (batch.fetchedCount() < DUE_BATCH_SIZE || (batch.lastTime() == null && progressed == 0)) {
                break;
            }
            if (batch.lastTime() != null) {
                afterTime = batch.lastTime();
                afterId = batch.tailId();
            }
        }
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
        AfterSalesTimelineAction timeoutAction;
        String timeoutNote;
        if (targetState == AfterSalesState.REJECTED) {
            timeoutAction = AfterSalesTimelineAction.APPEAL_TIMEOUT_CLOSED;
            timeoutNote = "申诉期届满自动关闭并释放退款预算";
        } else if (targetState == AfterSalesState.COUNTER_OFFERED) {
            timeoutAction = AfterSalesTimelineAction.APPEAL_TIMEOUT_CLOSED;
            timeoutNote = "买家超期未确认商家协商还价方案，系统自动关闭售后并释放退款预算";
        } else {
            timeoutAction = AfterSalesTimelineAction.RETURN_TIMEOUT_CLOSED;
            timeoutNote = "同意退货后七天未寄回，关闭售后并释放退款预算";
        }
        var entry = AfterSalesCase.TimelineEntry.of(
                now,
                SYSTEM.userId(),
                AfterSalesActorRole.SYSTEM,
                timeoutAction,
                AfterSalesState.CLOSED,
                timeoutNote);
        var closed = afterSalesCase.withdraw(entry);
        tx.save(closed, afterSalesCase.version());
        eventJournal.emit(tx, SYSTEM, OutboxEventType.AFTER_SALES_CLOSED, closed);
        return true;
    }

    private static boolean isOrderActionableForShipmentTimeout(
            ReadRepository tx, TradeOrder order, Map<String, Boolean> openAfterSalesCache) {
        if (order == null
                || order.stateEnum() != TradeOrderState.ACTIVE
                || !order.isPaid()
                || order.refundBudget().held() > 0
                || !order.refundBudget().pendingAttribution().isEmpty()) {
            return false;
        }
        return !openAfterSalesCache.computeIfAbsent(
                order.id(), ignored -> !AfterSalesCases.listOpenCasesForOrder(tx, order).isEmpty());
    }

    private int autoConfirmExpressShipments(ShipmentState targetState) {
        int confirmed = 0;
        Set<String> seen = new HashSet<>();
        Instant afterTime = null;
        String afterId = null;
        for (int round = 0; round < MAX_BATCH_ROUNDS; round++) {
            Instant now = runtime.now();
            Instant shippedBefore = now.minus(expressAutoConfirmAfter);
            Instant cTime = afterTime;
            String cId = afterId;
            var batch = runtime.uow().readOnly(tx -> {
                var due = tx.findDueExpressAutoConfirmShipmentIds(
                        targetState.name(), shippedBefore, cTime, cId, DUE_BATCH_SIZE);
                if (due.isEmpty()) {
                    return new DueBatch(List.of(), 0, null, null);
                }
                var shipmentsById = tx.findAll(Shipment.class, due);
                var orderIds = shipmentsById.values().stream()
                        .map(Shipment::orderId)
                        .filter(id -> id != null && !id.isBlank())
                        .distinct()
                        .toList();
                var ordersById = orderIds.isEmpty()
                        ? Map.<String, TradeOrder>of()
                        : tx.findAll(TradeOrder.class, orderIds);
                var openAfterSalesCache = new HashMap<String, Boolean>();
                var actionable = new ArrayList<String>(due.size());
                for (String id : due) {
                    var shipment = shipmentsById.get(id);
                    if (shipment == null || shipment.stateEnum() != targetState) {
                        continue;
                    }
                    var order = ordersById.get(shipment.orderId());
                    if (!isOrderActionableForShipmentTimeout(tx, order, openAfterSalesCache)) {
                        continue;
                    }
                    if (!shipment.autoConfirmReceiptDue(now, order.createdAt(), expressAutoConfirmAfter)) {
                        continue;
                    }
                    actionable.add(id);
                }
                String tailId = due.get(due.size() - 1);
                var tailShipment = shipmentsById.get(tailId);
                Instant lastTime = due.size() < DUE_BATCH_SIZE || tailShipment == null
                        ? null
                        : tailShipment.shippedAt() == null ? Instant.EPOCH : tailShipment.shippedAt();
                return new DueBatch(actionable, due.size(), tailId, lastTime);
            });
            JobProgress.advanced();
            if (batch.fetchedCount() == 0) {
                break;
            }
            int progressed = 0;
            for (String id : batch.actionableIds()) {
                if (!seen.add(id)) {
                    continue;
                }
                JobProgress.advanced();
                if (tryAutoConfirmExpressShipment(id, targetState)) {
                    confirmed++;
                    progressed++;
                }
            }
            if (batch.fetchedCount() < DUE_BATCH_SIZE || (batch.lastTime() == null && progressed == 0)) {
                break;
            }
            if (batch.lastTime() != null) {
                afterTime = batch.lastTime();
                afterId = batch.tailId();
            }
        }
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
        Set<String> seen = new HashSet<>();
        Instant afterTime = null;
        String afterId = null;
        for (int round = 0; round < MAX_BATCH_ROUNDS; round++) {
            Instant cTime = afterTime;
            String cId = afterId;
            var batch = runtime.uow().readOnly(tx -> {
                Instant now = runtime.now();
                var due = tx.findDueReadyPickupShipmentIds(now, cTime, cId, DUE_BATCH_SIZE);
                if (due.isEmpty()) {
                    return new DueBatch(List.of(), 0, null, null);
                }
                var shipmentsById = tx.findAll(Shipment.class, due);
                var orderIds = shipmentsById.values().stream()
                        .map(Shipment::orderId)
                        .filter(id -> id != null && !id.isBlank())
                        .distinct()
                        .toList();
                var ordersById = orderIds.isEmpty()
                        ? Map.<String, TradeOrder>of()
                        : tx.findAll(TradeOrder.class, orderIds);
                var openAfterSalesCache = new HashMap<String, Boolean>();
                var actionable = new ArrayList<String>(due.size());
                for (String id : due) {
                    var shipment = shipmentsById.get(id);
                    if (shipment == null
                            || shipment.stateEnum() != ShipmentState.READY
                            || !shipment.pickupExpired(now)) {
                        continue;
                    }
                    var order = ordersById.get(shipment.orderId());
                    if (!isOrderActionableForShipmentTimeout(tx, order, openAfterSalesCache)) {
                        continue;
                    }
                    actionable.add(id);
                }
                String tailId = due.get(due.size() - 1);
                var tailShipment = shipmentsById.get(tailId);
                Instant lastTime = due.size() < DUE_BATCH_SIZE || tailShipment == null
                        ? null
                        : tailShipment.pickupExpiresAt();
                return new DueBatch(actionable, due.size(), tailId, lastTime);
            });
            JobProgress.advanced();
            if (batch.fetchedCount() == 0) {
                break;
            }
            int progressed = 0;
            for (String id : batch.actionableIds()) {
                if (!seen.add(id)) {
                    continue;
                }
                JobProgress.advanced();
                if (tryExpireReadyPickup(id)) {
                    expiredCount++;
                    progressed++;
                }
            }
            if (batch.fetchedCount() < DUE_BATCH_SIZE || (batch.lastTime() == null && progressed == 0)) {
                break;
            }
            if (batch.lastTime() != null) {
                afterTime = batch.lastTime();
                afterId = batch.tailId();
            }
        }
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
                AfterSalesState.APPLIED,
                AfterSalesState.COUNTER_OFFERED,
                AfterSalesState.REJECTED,
                AfterSalesState.RETURN_REQUIRED)) {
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
