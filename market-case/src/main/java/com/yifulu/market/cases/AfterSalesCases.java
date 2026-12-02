package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import java.util.function.Function;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;

import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.service.RefundFulfillmentAllocation;
import com.yifulu.market.domain.trade.service.RefundSourceCapacity;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.service.RefundTargetPolicy;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public final class AfterSalesCases {
    private final CaseSupport caseSupport;
    private final Function<Repository, PaymentReservationRepository> reservations;
    public AfterSalesCases(CaseSupport caseSupport, Function<Repository, PaymentReservationRepository> reservations) {
        this.reservations = reservations;
        this.caseSupport = caseSupport;
    }
    public AfterSalesCase open(Actor buyer, String key, ScalarRequests.AfterSalesOpen command) {
        return caseSupport.write(buyer, "OpenAfterSalesCase", key, command.fingerprintFields(), AfterSalesCase.class,
                tx -> caseSupport.owner(buyer, tx.get(TradeOrder.class, command.orderId())), tx -> {
                    // 1. 锁活买家与交易订单，并校验实付状态、售后类型与退款件数
                    caseSupport.lockActiveUser(tx, buyer);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    order.requirePaid();
                    var afterSalesType = AfterSalesType.parse(command.type());
                    require(command.quantities() != null && !command.quantities().isEmpty(), "EMPTY_REFUND");

                    // 2. 校验售后举证材料归属及用途，按订单领域规则核验运费退款资格
                    caseSupport.evidence(tx, buyer, command.evidenceIds());
                    for (String id : command.evidenceIds())
                        require(tx.get(com.yifulu.market.domain.operations.model.aggregate.Records.Evidence.class, id)
                                .purpose()
                                .equals("AFTERSALES"), "WRONG_EVIDENCE_PURPOSE");
                    boolean refundFreight = command.includeFreight() && order.freightCents() > 0;
                    if (refundFreight) {
                        order.requireEligibleForFreightRefund(command.quantities());
                    }

                    // 3. 汇总在途包裹余量，校验退款来源池容量并冻结订单退款预算
                    var active = listOpenCasesForOrder(tx, order);
                    var shipments = !order.shipped().isEmpty()
                            ? OrderShipments.list(tx, order)
                            : List.<Shipment>of();
                    var balances = new TreeMap<String, TransitRefundBalance>();
                    for (String lineId : command.quantities().keySet())
                        balances.put(lineId,
                                OrderShipments.refundBalance(tx, caseSupport.codec, order, shipments, lineId));
                    var target = RefundTargetPolicy.reserve(order, active, balances, command.quantities(),
                            afterSalesType.name(),
                            command.refundPool(), command.shipmentId());
                    var reserved = order.refundBudget().reserve(order.lines(), command.quantities(),
                            refundFreight,
                            order.freightCents());
                    var next = order.budget(reserved.budget());
                    tx.save(next, order.version());

                    // 4. 通过领域工厂创建 APPLIED 售后单并写入首条时间线
                    Instant openedAt = caseSupport.now();
                    var after = AfterSalesCase.open(
                            caseSupport.id("as"),
                            buyer.userId(),
                            order.merchantId(),
                            order.id(),
                            afterSalesType,
                            reserved.allocation(),
                            command.reason(),
                            command.evidenceIds(),
                            target,
                            openedAt,
                            openedAt.plus(caseSupport.settings.afterSalesReviewTtl()));
                    tx.save(after, -1);
                    caseSupport.emit(tx, buyer, "AfterSalesOpened", after);
                    return after;
                });
    }
    private void authorizeReviewer(ReadRepository tx, Actor reviewer, AfterSalesCase after, boolean platform) {
        if (platform) {
            caseSupport.platform(tx, reviewer, "platform.aftersales.decide");
            require(!after.ownerId().equals(reviewer.userId())
                    && !caseSupport.isMerchantMember(tx, reviewer, after.merchantId()),
                    "SELF_ARBITRATION_FORBIDDEN");
        } else {
            caseSupport.merchant(tx, reviewer, after.merchantId(), "merchant.aftersales.review");
            require(!after.ownerId().equals(reviewer.userId()), "SELF_APPROVAL_FORBIDDEN");
        }
    }

    public AfterSalesCase review(Actor reviewer, String key, ScalarRequests.AfterSalesReview command) {
        return caseSupport.write(reviewer, "ReviewAfterSales", key, command.fingerprintFields(), AfterSalesCase.class,
                tx -> {
                    var after = tx.get(AfterSalesCase.class, command.afterSalesId());
                    authorizeReviewer(tx, reviewer, after, after.stateEnum() == AfterSalesState.DISPUTED);
                }, tx -> {
                    // 1. 驳回路径可能终结关闭并释放预算，须先锁订单再锁售后单（保持固定锁顺序防死锁）
                    var peek = tx.get(AfterSalesCase.class, command.afterSalesId());
                    TradeOrder lockedOrder = !command.approve()
                            ? tx.getForUpdate(TradeOrder.class, peek.orderId())
                            : null;
                    var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    boolean isPlatform = old.stateEnum() == AfterSalesState.DISPUTED;
                    authorizeReviewer(tx, reviewer, old, isPlatform);

                    // 2. 推导审核/仲裁动作并执行领域状态流转
                    AfterSalesTimelineAction reviewAction = isPlatform
                            ? (command.approve()
                                    ? AfterSalesTimelineAction.PLATFORM_ARBITRATED_APPROVE
                                    : AfterSalesTimelineAction.PLATFORM_ARBITRATED_REJECT)
                            : (command.approve()
                                    ? AfterSalesTimelineAction.MERCHANT_APPROVED
                                    : AfterSalesTimelineAction.MERCHANT_REJECTED);
                    var entry = AfterSalesCase.TimelineEntry.of(caseSupport.now(), reviewer.userId(),
                            isPlatform ? "PLATFORM" : "MERCHANT",
                            reviewAction,
                            old.stateEnum(), command.reason());
                    var next = old.review(command.approve(), command.reason(),
                            caseSupport.now().plus(caseSupport.settings.afterSalesReviewTtl()), entry,
                            command.returnDisposition());

                    // 3. 若仲裁驳回进入 CLOSED 终态，立即释放该笔售后占用的退款预算
                    if (next.stateEnum() == AfterSalesState.CLOSED) {
                        var order = lockedOrder;
                        tx.save(order.budget(order.refundBudget().release(old.allocation())), order.version());
                    }
                    tx.save(next, old.version());
                    String eventName = command.approve()
                            ? "AfterSalesApproved"
                            : next.stateEnum() == AfterSalesState.CLOSED ? "AfterSalesClosed" : "AfterSalesRejected";
                    caseSupport.emit(tx, reviewer, eventName, next);
                    return next;
                }, (tx, decision) -> {
                    var current = tx.get(AfterSalesCase.class, decision.id());
                    var history = decision.timeline();
                    if (history.isEmpty()) {
                        // Pre-timeline ReviewAfterSales receipts: the merchant reviewed APPLIED v0 once.
                        // Each later review followed reviewer REJECTED -> DISPUTED pair (decision v3, v5, ...).
                        long version = decision.version();
                        require(version >= 1 && version % 2 == 1
                                && EnumSet.of(AfterSalesState.REJECTED, AfterSalesState.APPROVED,
                                        AfterSalesState.RETURN_REQUIRED).contains(decision.stateEnum()),
                                "FORBIDDEN");
                        authorizeReviewer(tx, reviewer, current, version > 1);
                        return;
                    }
                    // The winning decision may have closed the dispute. Its timeline identifies
                    // the reviewing side; membership, independence and permissions come from this snapshot.
                    var decisionEntry = history.get(history.size() - 1);
                    require(decisionEntry.actorId().equals(reviewer.userId())
                            && Set.of("MERCHANT", "PLATFORM").contains(decisionEntry.actorRole()),
                            "FORBIDDEN");
                    authorizeReviewer(tx, reviewer, current, decisionEntry.actorRole().equals("PLATFORM"));
                });
    }
    public AfterSalesCase dispute(Actor buyer, String key, ScalarRequests.AfterSalesDispute command) {
        return caseSupport.write(buyer, "DisputeAfterSales", key, command, AfterSalesCase.class,
                tx -> caseSupport.owner(buyer, tx.get(AfterSalesCase.class, command.afterSalesId())), tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    require(caseSupport.now().isBefore(old.reviewDeadline()), "DISPUTE_WINDOW_EXPIRED");
                    var entry = AfterSalesCase.TimelineEntry.of(caseSupport.now(), buyer.userId(), "BUYER",
                            AfterSalesTimelineAction.BUYER_DISPUTED,
                            AfterSalesState.DISPUTED, command.reason());
                    var next = old.dispute(command.reason(), entry);
                    tx.save(next, old.version());
                    caseSupport.emit(tx, buyer, "TradeDisputeOpened", next);
                    return next;
                });
    }
    public AfterSalesCase withdraw(Actor buyer, String key, ScalarRequests.AfterSalesId command) {
        return caseSupport.write(buyer, "WithdrawAfterSales", key, command, AfterSalesCase.class,
                tx -> caseSupport.owner(buyer, tx.get(AfterSalesCase.class, command.afterSalesId())), tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    var peek = tx.get(AfterSalesCase.class, command.afterSalesId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    var entry = AfterSalesCase.TimelineEntry.of(caseSupport.now(), buyer.userId(), "BUYER",
                            AfterSalesTimelineAction.BUYER_WITHDREW,
                            AfterSalesState.CLOSED, "买家主动撤回售后申请");
                    var next = old.withdraw(entry);
                    tx.save(order.budget(order.refundBudget().release(old.allocation())), order.version());
                    tx.save(next, old.version());
                    caseSupport.emit(tx, buyer, "AfterSalesClosed", next);
                    return next;
                });
    }
    public AfterSalesCase returnGoods(Actor buyer, String key, ScalarRequests.ReturnGoods command) {
        return caseSupport.write(buyer, "SubmitReturnShipment", key, command, AfterSalesCase.class,
                tx -> caseSupport.owner(buyer, tx.get(AfterSalesCase.class, command.afterSalesId())), tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
                    var entry = AfterSalesCase.TimelineEntry.of(caseSupport.now(), buyer.userId(), "BUYER",
                            AfterSalesTimelineAction.RETURN_SHIPPED,
                            AfterSalesState.RETURN_IN_TRANSIT, command.carrier() + ":" + command.trackingNo());
                    var next = old.returnGoods(command.carrier(), command.trackingNo(), entry);
                    tx.save(next, old.version());
                    caseSupport.emit(tx, buyer, "ReturnGoodsShipped", next);
                    return next;
                });
    }
    public AfterSalesCase inspect(Actor returnInspector, String key, ScalarRequests.ReturnInspect command) {
        return caseSupport.write(returnInspector, "InspectReturnedGoods", key, command, AfterSalesCase.class, tx -> {
            var after = tx.get(AfterSalesCase.class, command.afterSalesId());
            caseSupport.merchant(tx, returnInspector, after.merchantId(), "merchant.aftersales.review");
            require(!after.ownerId().equals(returnInspector.userId()), "SELF_APPROVAL_FORBIDDEN");
        }, tx -> {
            var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
            boolean approved = command.approved() == null || command.approved();
            var entry = AfterSalesCase.TimelineEntry.of(caseSupport.now(), returnInspector.userId(), "MERCHANT",
                    approved
                            ? AfterSalesTimelineAction.RETURN_INSPECTED
                            : AfterSalesTimelineAction.RETURN_INSPECT_REJECTED,
                    approved ? AfterSalesState.APPROVED : AfterSalesState.REJECTED, command.note());
            var next = old.inspectReturn(approved, command.note(),
                    caseSupport.now().plus(caseSupport.settings.afterSalesReviewTtl()), entry);
            tx.save(next, old.version());
            caseSupport.emit(tx, returnInspector, approved ? "ReturnedGoodsInspected" : "AfterSalesRejected", next);
            return next;
        });
    }
    public RefundOrder requestRefund(Actor refundRequester, String key, ScalarRequests.AfterSalesId command) {
        return caseSupport.write(refundRequester, "RequestRefund", key, command, RefundOrder.class, tx -> {
            var after = tx.get(AfterSalesCase.class, command.afterSalesId());
            if (caseSupport.hasMerchantPermission(tx, refundRequester, after.merchantId(), "merchant.refund.request")) {
                require(!after.ownerId().equals(refundRequester.userId()), "SELF_APPROVAL_FORBIDDEN");
            } else {
                caseSupport.platform(tx, refundRequester, "platform.payment.verify");
                require(!after.ownerId().equals(refundRequester.userId())
                        && !caseSupport.isMerchantMember(tx, refundRequester, after.merchantId()),
                        "MAKER_CHECKER_REQUIRED");
            }
        }, tx -> {
            var after = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
            String refundId = "refund_" + after.id();
            var previous = tx.find(RefundOrder.class, refundId);
            if (previous.isPresent())
                return previous.get();
            var order = tx.get(TradeOrder.class, after.orderId());
            var payment = tx.get(PaymentOrder.class, "pay_" + order.id());
            require(payment.state().equals("SUCCEEDED"), "PAYMENT_NOT_CONFIRMED");
            String role = caseSupport.hasMerchantPermission(tx, refundRequester, after.merchantId(),
                    "merchant.refund.request")
                            ? "MERCHANT"
                            : "PLATFORM";
            var entry = AfterSalesCase.TimelineEntry.of(caseSupport.now(), refundRequester.userId(), role,
                    AfterSalesTimelineAction.REFUND_REQUESTED, AfterSalesState.REFUNDING,
                    refundId);
            var pending = after.refundRequested(entry);
            var refund = RefundOrder.requested(refundId, after.ownerId(), after.merchantId(), after.orderId(),
                    payment.id(), after.id(), after.allocation().total(), refundRequester.userId());
            tx.save(refund, -1);
            tx.save(pending, after.version());
            caseSupport.emit(tx, refundRequester, "RefundRequested", refund);
            return refund;
        });
    }
    public RefundOrder resolveLatePayment(Actor financeOperator, String key, ScalarRequests.LatePaymentRefund command) {
        return caseSupport.write(financeOperator, "ReverseLatePayment", key, command, RefundOrder.class,
                tx -> caseSupport.platform(tx, financeOperator, "platform.payment.verify"), tx -> {
                    Checks.text(command.reason(), "REASON", 1000);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    require(order.stateEnum().isPaymentException(), "ORDER_NOT_PAYMENT_EXCEPTION");
                    require(!order.ownerId().equals(financeOperator.userId())
                            && !caseSupport.isMerchantMember(tx, financeOperator, order.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    String id = "late_" + order.id();
                    var previous = tx.findForUpdate(RefundOrder.class, id);
                    if (previous.isPresent() && !previous.get().state().equals("CANCELLED"))
                        return previous.get();
                    if (previous.isPresent()) {
                        id = "late_" + order.id() + "_" + caseSupport.id("retry");
                    }
                    require(order.refundBudget().held() == 0, "REFUND_IN_PROGRESS");
                    var payment = tx.get(PaymentOrder.class, "pay_" + order.id());
                    require(payment.state().equals("SUCCEEDED"), "PAYMENT_NOT_CONFIRMED");
                    var qty = new TreeMap<String, Integer>();
                    order.lines().forEach(l -> qty.put(l.lineId(), l.quantity()));
                    var allocation = order.refundBudget().reserve(order.lines(), qty, order.freightCents() > 0,
                            order.freightCents());
                    tx.save(order.budget(allocation.budget()), order.version());
                    var refund = RefundOrder.requested(id, order.ownerId(), order.merchantId(), order.id(),
                            payment.id(), null, order.totalCents(), financeOperator.userId());
                    tx.save(refund, -1);
                    caseSupport.emit(tx, financeOperator, "LatePaymentRefundRequested", refund);
                    return refund;
                }, (tx, committed) -> {
                    caseSupport.platform(tx, financeOperator, "platform.payment.verify");
                    require(!committed.ownerId().equals(financeOperator.userId())
                            && !caseSupport.isMerchantMember(tx, financeOperator, committed.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                });
    }
    public RefundOrder confirmRefund(Actor refundApprover, String key, ScalarRequests.RefundConfirm command) {
        ScalarRequests.RefundConfirm normalized = command != null && command.externalReference() != null
                ? new ScalarRequests.RefundConfirm(command.refundId(), command.externalReference().trim(),
                        command.amountCents(),
                        command.refundedAt())
                : command;
        return caseSupport.write(refundApprover, "ConfirmRefundFact", key, normalized, RefundOrder.class,
                tx -> caseSupport.platform(tx, refundApprover, "platform.payment.verify"), tx -> {
                    Checks.notNull(normalized, "REFUND_CONFIRM");
                    String external = Checks.text(normalized.externalReference(), "REFUND_REFERENCE", 160);
                    var refundPeek = tx.get(RefundOrder.class, normalized.refundId());
                    tx.getForUpdate(TradeOrder.class, refundPeek.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, refundPeek.paymentId());
                    var refund = tx.getForUpdate(RefundOrder.class, normalized.refundId());
                    requireIndependentApprover(tx, refundApprover, refund);
                    require(payment.channel().equals("BANK")
                            || (!caseSupport.settings.liveMode() && payment.channel().equals("TEST")),
                            "REFUND_CHANNEL_ADAPTER_REQUIRED");
                    if (payment.channel().equals("BANK") && caseSupport.settings.liveMode()) {
                        require(normalized.refundedAt() != null, "INVALID_REFUND_TIME");
                    }
                    if (normalized.refundedAt() != null) {
                        require(!normalized.refundedAt().isAfter(caseSupport.now().plusSeconds(300)),
                                "INVALID_REFUND_TIME");
                        require(payment.paidAt() == null || !normalized.refundedAt().isBefore(payment.paidAt()),
                                "INVALID_REFUND_TIME");
                    }
                    Instant providerRefundedAt = normalized.refundedAt() != null
                            ? normalized.refundedAt()
                            : caseSupport.now();
                    return applyRefundFact(tx, refundApprover, refund, normalized.amountCents(), external,
                            refundApprover.userId(),
                            providerRefundedAt, payment.channel());
                }, (tx, committed) -> {
                    caseSupport.platform(tx, refundApprover, "platform.payment.verify");
                    requireIndependentApprover(tx, refundApprover, committed);
                });
    }
    public RefundOrder cancelRefund(Actor financeOperator, String key, ScalarRequests.RefundCancel command) {
        return caseSupport.write(financeOperator, "CancelRefundOrder", key, command, RefundOrder.class,
                tx -> caseSupport.platform(tx, financeOperator, "platform.payment.verify"), tx -> {
                    Checks.notNull(command, "REFUND_CANCEL");
                    String targetRefundId = Checks.text(command.refundId(), "REFUND_ID", 100);
                    String reason = Checks.text(command.reason(), "REASON", 1000);
                    var refundPeek = tx.get(RefundOrder.class, targetRefundId);
                    var order = tx.getForUpdate(TradeOrder.class, refundPeek.orderId());
                    var refund = tx.getForUpdate(RefundOrder.class, targetRefundId);
                    require(!refund.ownerId().equals(financeOperator.userId())
                            && !caseSupport.isMerchantMember(tx, financeOperator, refund.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    if (refund.state().equals("CANCELLED"))
                        return refund;
                    var cancelled = refund.cancel(financeOperator.userId(), caseSupport.now());
                    if (refund.afterSalesId() != null && !refund.afterSalesId().isBlank()) {
                        var after = tx.getForUpdate(AfterSalesCase.class, refund.afterSalesId());
                        tx.save(order.budget(order.refundBudget().release(after.allocation())), order.version());
                        var entry = AfterSalesCase.TimelineEntry.of(caseSupport.now(), financeOperator.userId(),
                                "PLATFORM", AfterSalesTimelineAction.REFUND_CANCELLED, AfterSalesState.CLOSED, reason);
                        var closedCase = after.cancelRefund(entry);
                        tx.save(closedCase, after.version());
                        caseSupport.emit(tx, financeOperator, "AfterSalesClosed", closedCase);
                    } else {
                        var budget = order.refundBudget();
                        var allocation = new RefundBudget.Allocation(budget.heldQty(), budget.heldCents(),
                                budget.freightHeld());
                        tx.save(order.budget(budget.release(allocation)), order.version());
                    }
                    tx.save(cancelled, refund.version());
                    caseSupport.recordReview(tx, financeOperator, cancelled.merchantId(),
                            Aggregate.typeCode(RefundOrder.class), cancelled.id(), refund.version(),
                            "REFUND_CANCELLED", reason, refund);
                    caseSupport.emit(tx, financeOperator, "RefundCancelled", cancelled);
                    return cancelled;
                }, (tx, committed) -> {
                    caseSupport.platform(tx, financeOperator, "platform.payment.verify");
                    require(!committed.ownerId().equals(financeOperator.userId())
                            && !caseSupport.isMerchantMember(tx, financeOperator, committed.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                });
    }
    void requireIndependentApprover(ReadRepository tx, Actor refundApprover, RefundOrder refund) {
        require(!refund.ownerId().equals(refundApprover.userId())
                && !caseSupport.isMerchantMember(tx, refundApprover, refund.merchantId()),
                "MAKER_CHECKER_REQUIRED");
        require(refund.requestedBy().isEmpty() || !refund.requestedBy().equals(refundApprover.userId()),
                "MAKER_CHECKER_REQUIRED");
        if (refund.requestedBy().isEmpty() && refund.afterSalesId() != null && !refund.afterSalesId().isBlank()) {
            tx.find(AfterSalesCase.class, refund.afterSalesId()).ifPresent(afterCase -> {
                String latestRequester = null;
                for (var entry : afterCase.timeline()) {
                    if (AfterSalesCase.ACTION_REFUND_REQUESTED.equals(entry.action())) {
                        latestRequester = entry.actorId();
                    }
                }
                if (latestRequester != null) {
                    require(!latestRequester.equals(refundApprover.userId()), "MAKER_CHECKER_REQUIRED");
                }
            });
        }
    }
    RefundOrder applyRefundFact(Repository tx, Actor recordingActor, RefundOrder refund, long amount, String external) {
        return applyRefundFact(tx, recordingActor, refund, amount, external, null, caseSupport.now(), null);
    }
    RefundOrder applyRefundFact(Repository tx, Actor recordingActor, RefundOrder refund, long amount, String external,
            Instant providerRefundedAt) {
        return applyRefundFact(tx, recordingActor, refund, amount, external, null, providerRefundedAt, null);
    }
    RefundOrder applyRefundFact(Repository tx, Actor recordingActor, RefundOrder refund, long amount,
            String external,
            String directApproverId, Instant providerRefundedAt, String settlementChannel) {
        external = Checks.text(external, "REFUND_REFERENCE", 160);
        // 1. 按固定锁序锁定订单/支付单/退款单，校验三方归属一致并唯一认领外部退款流水号
        var order = tx.getForUpdate(TradeOrder.class, refund.orderId());
        var payment = tx.getForUpdate(PaymentOrder.class, refund.paymentId());
        refund = tx.getForUpdate(RefundOrder.class, refund.id());
        require(amount == refund.amountCents() && order.id().equals(payment.orderId())
                && order.merchantId().equals(payment.merchantId()) && order.merchantId().equals(refund.merchantId())
                && order.ownerId().equals(payment.ownerId()) && order.ownerId().equals(refund.ownerId()),
                "REFUND_FACT_MISMATCH");
        String effectiveChannel = settlementChannel != null && !settlementChannel.isBlank()
                ? settlementChannel.strip().toUpperCase(Locale.ROOT)
                : payment.channel();
        String claimRef = effectiveChannel.equals("WECHAT") ? external : external.toUpperCase(Locale.ROOT);
        tx.claim("refundProvider",
                caseSupport.security.hash(effectiveChannel + ":" + payment.payeeRef() + ":" + claimRef),
                refund.id());
        if (refund.state().equals("SUCCEEDED")) {
            require(effectiveChannel.equals("WECHAT")
                    ? external.equals(refund.providerRefundNo())
                    : external.equalsIgnoreCase(refund.providerRefundNo()),
                    "REFUND_REFERENCE_MISMATCH");
            return refund;
        }

        // 2. 落定退款单渠道/直核确认事实，并扣减支付单已退余额
        Instant now = caseSupport.now();
        Instant effectiveRefundedAt = providerRefundedAt != null ? providerRefundedAt : now;
        var next = directApproverId != null
                ? refund.confirm(external, amount, now, directApproverId, effectiveRefundedAt, effectiveChannel)
                : refund.confirmChannel(external, amount, now, effectiveRefundedAt);
        tx.save(payment.refund(next.amountCents()), payment.version());
        TradeOrder updatedOrder;

        // 3. 分支 A（售后退款）：结算履约来源池、返仓额度、清仓停售及包裹扣减，并推进售后单至 REFUNDED
        if (refund.afterSalesId() != null) {
            var after = tx.getForUpdate(AfterSalesCase.class, refund.afterSalesId());
            require(after.orderId().equals(order.id()) && after.ownerId().equals(order.ownerId())
                    && after.merchantId().equals(order.merchantId()), "REFUND_FACT_MISMATCH");
            var confirmedQuantities = after.allocation().quantities();
            var byShipment = new TreeMap<String, Map<String, Integer>>();
            var pending = new TreeMap<String, RefundBudget.PendingLine>();
            AfterSalesCase.ParcelRefundFact parcelFact = null;
            var fulfillment = RefundFulfillmentAllocation.empty();
            if (after.typeEnum().isRefundOnly()) {
                var target = after.refundTarget();
                var shipments = OrderShipments.list(tx, order);
                if (order.delivery().method() == DeliveryMethod.SHIP)
                    parcelFact = OrderShipments.captureRefundFact(tx, order, after, effectiveRefundedAt,
                            target == null ? confirmedQuantities.keySet() : target.inTransit().keySet(), shipments);
                if (target == null) {
                    var historical = HistoricalRefundAllocation.plan(tx, caseSupport.codec, order, after,
                            shipments, listOpenCasesForOrder(tx, order), parcelFact);
                    fulfillment = historical.fulfillment();
                    pending.putAll(historical.pending());
                    byShipment.putAll(historical.parcels());
                } else {
                    fulfillment = settleReservedPreReceipt(tx, order, after);
                    var transit = new TreeMap<>(target.inTransit());
                    for (var entry : target.inTransit().entrySet()) {
                        String line = entry.getKey();
                        String id = target.shipmentByLine().get(line);
                        if (parcelFact != null && !parcelFact.includes(line, id)) {
                            transit.remove(line);
                            pending.put(line, RefundBudget.PendingLine.conflicting(entry.getValue()));
                        } else if (parcelFact == null || !parcelFact.unordered().contains(id)) {
                            byShipment.computeIfAbsent(id, ignored -> new TreeMap<>()).put(line, entry.getValue());
                        }
                    }
                    fulfillment = new RefundFulfillmentAllocation(fulfillment.unshippedByLine(), transit,
                            fulfillment.cancelledPickupByLine(), fulfillment.cancelledByShipment());
                }
            }
            recordReturnAllowance(tx, order, after.typeEnum().isReturnRefund()
                    ? confirmedQuantities
                    : fulfillment.unshippedByLine());
            if (after.typeEnum().isReturnRefund() && order.sceneEnum() == MarketScene.CLEARANCE) {
                var listings = confirmedQuantities.keySet().stream().map(order::line)
                        .map(OrderLine::listingId).distinct().sorted().toList();
                for (String listingId : listings) {
                    var listing = tx.getForUpdate(Listing.class, listingId);
                    if (listing.state().equals("PUBLISHED")) {
                        var suspended = listing.suspend("清仓退货已验收，重新核验成色后送审");
                        tx.save(suspended, listing.version());
                        caseSupport.emit(tx, recordingActor, "ListingSuspended", suspended);
                    }
                }
            }
            if (parcelFact != null)
                parcelFact = parcelFact.settled(fulfillment.inTransitByLine(), byShipment);
            var budget = order.refundBudget().confirm(after.allocation(), fulfillment.unshippedByLine(),
                    fulfillment.inTransitByLine()).withPending(after.id(), pending);
            for (var parcel : byShipment.entrySet()) {
                var shipment = tx.getForUpdate(Shipment.class, parcel.getKey());
                require(sameOrder(order, shipment), "INVALID_REFUND_SHIPMENT");
                tx.save(shipment.refundInTransit(parcel.getValue()), shipment.version());
            }
            for (var cancelEntry : fulfillment.cancelledByShipment().entrySet()) {
                var sh = tx.getForUpdate(Shipment.class, cancelEntry.getKey());
                var updatedSh = sh.reduceOrCancelReadyPickup(cancelEntry.getValue());
                if (updatedSh != sh) {
                    tx.save(updatedSh, sh.version());
                    if (updatedSh.state().equals("CANCELLED")) {
                        caseSupport.emit(tx, recordingActor, "PickupCancelled", updatedSh);
                    }
                }
            }
            updatedOrder = applyWithRemainingSources(tx, order, budget, fulfillment.cancelledPickupByLine(),
                    confirmedQuantities.keySet());
            tx.save(updatedOrder, order.version());
            var entry = AfterSalesCase.TimelineEntry.of(caseSupport.now(), recordingActor.userId(),
                    recordingActor.userId().startsWith("system") ? "SYSTEM" : "PLATFORM",
                    AfterSalesTimelineAction.REFUND_CONFIRMED,
                    AfterSalesState.REFUNDED, external);
            tx.save(after.refunded(entry).withSettlementFacts(parcelFact, fulfillment.unshippedByLine()),
                    after.version());
        } else {
            // 4. 分支 B（迟到异常收款全额冲正）：订单闭环为 CANCELLED/REFUNDED_EXCEPTION 并释放库存预占
            var budget = order.refundBudget();
            var allocation = new RefundBudget.Allocation(budget.heldQty(), budget.heldCents(), budget.freightHeld());
            updatedOrder = order.exceptionRefunded(budget.confirm(allocation));
            tx.save(updatedOrder, order.version());
            var inventory = reservations.apply(tx);
            var hold = inventory.lock(order.id());
            if (hold.isReserved())
                inventory.release(hold);
        }

        // 5. 同步代发对账结算、微信发货状态与关联开票申请（已开票标记待红冲，待开票自动退回）
        SupplierDispatchSettlement.onRefund(caseSupport, tx, recordingActor, updatedOrder);

        WechatShippingSyncCases.refreshLastShipmentAfterRefund(tx, order, updatedOrder, now);
        tx.save(next, refund.version());
        tx.findForUpdate(com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest.class,
                InvoiceCases.invoiceIdForOrder(order.id()))
                .ifPresent(inv -> {
                    if (inv.state().equals("ISSUED") || inv.state().equals("RED_FLUSH_REQUIRED")) {
                        var flagged = inv.requireRedFlush("订单退款触发待红冲:" + next.id(), caseSupport.now());
                        tx.save(flagged, inv.version());
                        caseSupport.emit(tx, recordingActor, "InvoiceRedFlushRequired", flagged);
                    } else if (inv.state().equals("REQUESTED")) {
                        var rejected = inv.reject("订单发生退款，原开票申请已自动退回:" + next.id(), caseSupport.now());
                        tx.save(rejected, inv.version());
                        caseSupport.emit(tx, recordingActor, "InvoiceRejected", rejected);
                    }
                });
        // 已出库并签收的退货/破损退款不自动恢复库存，返仓再售须经独立质检上架流程；未出库或未核销自提退款已原位还原在库可售数。
        caseSupport.emit(tx, recordingActor, "RefundConfirmed", next);
        return next;
    }
    public AfterSalesCase attributeRefundSource(Actor operator, String key,
            ScalarRequests.AttributeRefundSource command) {
        return caseSupport.write(operator, "AttributeRefundSource", key, command, AfterSalesCase.class,
                tx -> authorizeReviewer(tx, operator, tx.get(AfterSalesCase.class, command.afterSalesId()), true),
                tx -> {
                    var peek = tx.get(AfterSalesCase.class, command.afterSalesId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var after = tx.getForUpdate(AfterSalesCase.class, peek.id());
                    authorizeReviewer(tx, operator, after, true);
                    require(after.ownerId().equals(order.ownerId()) && after.merchantId().equals(order.merchantId()),
                            "REFUND_FACT_MISMATCH");
                    String line = command.lineId();
                    String source = Checks.text(command.source(), "ATTRIBUTION_SOURCE", 100);
                    int quantity = Checks.qty(command.quantity());
                    String reason = Checks.text(command.reason(), "ATTRIBUTION_REASON", 500);
                    require(command.evidenceId() != null && after.evidenceIds().contains(command.evidenceId()),
                            "INVALID_ATTRIBUTION_EVIDENCE");
                    boolean parcel = !RefundBudget.RECEIVED.equals(source) && !RefundBudget.UNSHIPPED.equals(source);
                    boolean pickup = parcel && order.delivery().method() == DeliveryMethod.PICKUP;
                    var shipments = OrderShipments.list(tx, order);
                    var options = HistoricalRefundAllocation.options(tx, caseSupport.codec, order, line, shipments,
                            listOpenCasesForOrder(tx, order), after);
                    require(quantity <= options.getOrDefault(source, 0), "HISTORICAL_REFUND_QUANTITY_EXCEEDED");
                    var budget = order.refundBudget().attribute(after.id(), line, source, quantity, pickup,
                            HistoricalRefundAllocation.physical(order, line, shipments).getOrDefault(source, 0));
                    if (pickup || RefundBudget.UNSHIPPED.equals(source))
                        recordReturnAllowance(tx, order, Map.of(line, quantity));
                    if (parcel) {
                        var shipment = tx.getForUpdate(Shipment.class, source);
                        require(sameOrder(order, shipment), "INVALID_REFUND_SHIPMENT");
                        var revised = pickup
                                ? shipment.reduceOrCancelReadyPickup(Map.of(line, quantity))
                                : shipment.refundInTransit(Map.of(line, quantity));
                        tx.save(revised, shipment.version());
                        if (revised.state().equals("CANCELLED"))
                            caseSupport.emit(tx, operator, "PickupCancelled", revised);
                    }
                    var updated = applyWithRemainingSources(tx, order, budget,
                            pickup ? Map.of(line, quantity) : Map.of(), Set.of(line));
                    tx.save(updated, order.version());
                    SupplierDispatchSettlement.onRefund(caseSupport, tx, operator, updated);
                    WechatShippingSyncCases.refreshLastShipmentAfterRefund(tx, order, updated, caseSupport.now());
                    var revised = after.attributeRefund(AfterSalesCase.TimelineEntry.of(caseSupport.now(),
                            operator.userId(), "PLATFORM", AfterSalesTimelineAction.REFUND_SOURCE_ATTRIBUTED,
                            after.stateEnum(), "已核实履约归属"));
                    if (parcel && !pickup && after.parcelRefundFact() != null)
                        revised = revised
                                .withParcelRefundFact(after.parcelRefundFact().attributed(line, source, quantity));
                    tx.save(revised, after.version());
                    caseSupport.recordReview(tx, operator, after.merchantId(), "AfterSalesCase", after.id(),
                            revised.version(), "REFUND_SOURCE_ATTRIBUTED", reason, command);
                    caseSupport.emit(tx, operator, "HistoricalRefundSourceAttributed", revised);
                    return revised;
                }, (tx, saved) -> authorizeReviewer(tx, operator, tx.get(AfterSalesCase.class, saved.id()), true));
    }

    private static TradeOrder applyWithRemainingSources(ReadRepository tx, TradeOrder order, RefundBudget budget,
            Map<String, Integer> cancelled, Set<String> lines) {
        var updated = order.applyRefund(budget, cancelled);
        if (budget.pendingAttribution().isEmpty())
            return updated;
        var shipments = OrderShipments.list(tx, order);
        for (String line : lines) {
            if (budget.pendingQuantity(line) > 0)
                budget = budget.limitSources(line, HistoricalRefundAllocation.physical(updated, line, shipments));
        }
        return budget == updated.refundBudget() ? updated : order.applyRefund(budget, cancelled);
    }

    private static boolean sameOrder(TradeOrder order, Shipment shipment) {
        return order.id().equals(shipment.orderId()) && order.merchantId().equals(shipment.merchantId())
                && order.ownerId().equals(shipment.ownerId());
    }

    private static void recordReturnAllowance(Repository tx, TradeOrder order, Map<String, Integer> quantities) {
        // InventoryItem (stock ID ascending), then any Listing locks (listing ID ascending).
        var quotas = RefundFulfillmentAllocation.returnAllowanceByStock(order, quantities);
        for (var quota : quotas.entrySet()) {
            var stock = tx.getForUpdate(InventoryItem.class, quota.getKey());
            require(stock.merchantId().equals(order.merchantId()), "INVALID_REFUND_STOCK");
            tx.save(stock.recordRefundAllowance(quota.getValue()), stock.version());
        }
    }

    private RefundFulfillmentAllocation settleReservedPreReceipt(ReadRepository tx, TradeOrder order,
            AfterSalesCase after) {
        var reserved = after.refundTarget().unshipped();
        var ready = readyPickupQuantities(tx, order);
        if (reserved.keySet().stream().noneMatch(line -> order.refundBudget().pendingQuantity(line) > 0)) {
            var result = RefundFulfillmentAllocation.forRefundOnly(order, reserved, ready);
            require(result.unshippedByLine().equals(reserved), "REFUND_HOLD_MISMATCH");
            return result;
        }
        var shipments = OrderShipments.list(tx, order);
        var active = listOpenCasesForOrder(tx, order);
        var capacities = new TreeMap<String, RefundSourceCapacity>();
        reserved.keySet().forEach(line -> capacities.put(line,
                HistoricalRefundAllocation.capacity(tx, caseSupport.codec, order, line, shipments, active,
                        after.id())));
        return RefundFulfillmentAllocation.forReservedPreReceipt(order, reserved, ready, capacities);
    }

    private Map<String, Map<String, Integer>> readyPickupQuantities(ReadRepository tx, TradeOrder order) {
        if (order.delivery().method() != DeliveryMethod.PICKUP) {
            return Map.of();
        }
        var readyShipments = new ArrayList<Shipment>();
        String cursor = null;
        do {
            var page = tx.query(Shipment.class,
                    new Repository.Query(order.ownerId(), order.merchantId(), "READY", cursor, 100));
            for (var sh : page) {
                if (sh.orderId().equals(order.id())
                        && sh.method() == DeliveryMethod.PICKUP
                        && sh.state().equals("READY")) {
                    readyShipments.add(sh);
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        var expiryByShipment = new HashMap<String, Instant>();
        readyShipments.forEach(shipment -> expiryByShipment.put(shipment.id(), shipment.pickupExpiresAt()));
        var quantitiesByShipment = new TreeMap<String, Map<String, Integer>>(
                Comparator.comparing((String id) -> expiryByShipment.get(id)).thenComparing(Comparator.naturalOrder()));
        readyShipments
                .forEach(shipment -> quantitiesByShipment.put(shipment.id(), shipment.outstandingPickupQuantities()));
        return quantitiesByShipment;
    }
    static List<AfterSalesCase> listOpenCasesForOrder(ReadRepository tx, TradeOrder order) {
        var result = new ArrayList<AfterSalesCase>();
        String cursor = null;
        do {
            var page = tx.query(AfterSalesCase.class,
                    new Repository.Query(order.ownerId(), order.merchantId(), null, cursor, 100));
            for (var ac : page) {
                if (ac.orderId().equals(order.id()) && !ac.isTerminal()) {
                    result.add(ac);
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return result;
    }
}
