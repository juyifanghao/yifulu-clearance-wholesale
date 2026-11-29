package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import java.util.function.Function;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;

import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.service.RefundFulfillmentAllocation;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public final class AfterSalesCases {
    private static final Set<String> TERMINAL_CASE_STATES = Set.of("CLOSED", "REFUNDED");
    private final CaseSupport caseSupport;
    private final Function<Repository, PaymentReservationRepository> reservations;
    public AfterSalesCases(CaseSupport caseSupport, Function<Repository, PaymentReservationRepository> reservations) {
        this.reservations = reservations;
        this.caseSupport = caseSupport;
    }
    public AfterSalesCase open(Actor buyer, String key, ScalarRequests.AfterSalesOpen command) {
        return caseSupport.write(buyer, "OpenAfterSalesCase", key, command, AfterSalesCase.class,
                tx -> caseSupport.owner(buyer, tx.get(TradeOrder.class, command.orderId())), tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    var order = tx.getForUpdate(TradeOrder.class, command.orderId());
                    require(order.paymentState().equals("PAID"), "ORDER_NOT_PAID");
                    require(Set.of("REFUND_ONLY", "RETURN_REFUND").contains(command.type()), "INVALID_AFTERSALES_TYPE");
                    require(command.quantities() != null && !command.quantities().isEmpty(), "EMPTY_REFUND");
                    caseSupport.evidence(tx, buyer, command.evidenceIds());
                    for (String id : command.evidenceIds())
                        require(tx.get(com.yifulu.market.domain.operations.model.aggregate.Records.Evidence.class, id)
                                .purpose()
                                .equals("AFTERSALES"), "WRONG_EVIDENCE_PURPOSE");
                    if (command.includeFreight())
                        require(order.shipped().values().stream().allMatch(v -> v == 0)
                                && command.quantities().entrySet().stream().mapToInt(Map.Entry::getValue).sum() == order
                                        .lines().stream().mapToInt(OrderLine::quantity).sum(),
                                "FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER");
                    var openReturnHeldByLine = new HashMap<String, Integer>();
                    var openRefundOnlyHeldByLine = new HashMap<String, Integer>();
                    for (var openCase : listOpenCasesForOrder(tx, order)) {
                        var targetMap = openCase.type().equals("RETURN_REFUND")
                                ? openReturnHeldByLine
                                : openRefundOnlyHeldByLine;
                        openCase.allocation().quantities()
                                .forEach((lid, quantity) -> targetMap.merge(lid, quantity, Math::addExact));
                    }
                    command.quantities().forEach((id, rawQty) -> {
                        int qty = Checks.qty(rawQty);
                        var line = order.line(id);
                        int ordered = line.quantity();
                        int received = order.received().getOrDefault(id, 0);
                        int paidTotal = order.refundBudget().paidQty().getOrDefault(id, 0);
                        int paidUnshipped = order.refundBudget().unshippedRefundedQty().getOrDefault(id, 0);
                        int paidInTransit = order.refundBudget().inTransitRefundedQty().getOrDefault(id, 0);
                        int paidPostReceipt = Math.max(0, paidTotal - paidUnshipped - paidInTransit);
                        if (command.type().equals("RETURN_REFUND")) {
                            int openReturnHeld = openReturnHeldByLine.getOrDefault(id, 0);
                            int openRefundOnlyHeld = openRefundOnlyHeldByLine.getOrDefault(id, 0);
                            int preReceiptPool = Math.max(0, ordered - received - paidUnshipped - paidInTransit);
                            int postReceiptHeld = openReturnHeld + Math.max(0, openRefundOnlyHeld - preReceiptPool);
                            int receivedAvailable = Math.max(0, received - paidPostReceipt - postReceiptHeld);
                            require(qty <= receivedAvailable, "RETURN_QUANTITY_EXCEEDS_RECEIPT");
                        }
                    });
                    var reserved = order.refundBudget().reserve(order.lines(), command.quantities(),
                            command.includeFreight(),
                            order.freightCents());
                    var next = order.budget(reserved.budget());
                    tx.save(next, order.version());
                    var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), buyer.userId(), "BUYER", "OPENED",
                            "APPLIED",
                            command.reason());
                    var after = new AfterSalesCase(caseSupport.id("as"), 0, buyer.userId(), order.merchantId(),
                            order.id(), command.type(),
                            reserved.allocation(), command.reason(), command.evidenceIds(), "APPLIED", "", null, null,
                            caseSupport.now(),
                            caseSupport.now().plus(caseSupport.settings.afterSalesReviewTtl()), List.of(entry));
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
        return caseSupport.write(reviewer, "ReviewAfterSales", key, command, AfterSalesCase.class, tx -> {
            var after = tx.get(AfterSalesCase.class, command.afterSalesId());
            authorizeReviewer(tx, reviewer, after, after.state().equals("DISPUTED"));
        }, tx -> {
            var peek = tx.get(AfterSalesCase.class, command.afterSalesId());
            TradeOrder lockedOrder = !command.approve() ? tx.getForUpdate(TradeOrder.class, peek.orderId()) : null;
            var old = tx.getForUpdate(AfterSalesCase.class, command.afterSalesId());
            boolean isPlatform = old.state().equals("DISPUTED");
            authorizeReviewer(tx, reviewer, old, isPlatform);
            var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), reviewer.userId(),
                    isPlatform ? "PLATFORM" : "MERCHANT",
                    isPlatform
                            ? (command.approve() ? "PLATFORM_ARBITRATED_APPROVE" : "PLATFORM_ARBITRATED_REJECT")
                            : (command.approve() ? "MERCHANT_APPROVED" : "MERCHANT_REJECTED"),
                    old.state(), command.reason());
            var next = old.review(command.approve(), command.reason(),
                    caseSupport.now().plus(caseSupport.settings.afterSalesReviewTtl()), entry);
            if (next.state().equals("CLOSED")) {
                var order = lockedOrder;
                tx.save(order.budget(order.refundBudget().release(old.allocation())), order.version());
            }
            tx.save(next, old.version());
            String eventName = command.approve()
                    ? "AfterSalesApproved"
                    : next.state().equals("CLOSED") ? "AfterSalesClosed" : "AfterSalesRejected";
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
                        && Set.of("REJECTED", "APPROVED", "RETURN_REQUIRED").contains(decision.state()), "FORBIDDEN");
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
                    var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), buyer.userId(), "BUYER",
                            "BUYER_DISPUTED",
                            "DISPUTED", command.reason());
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
                    var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), buyer.userId(), "BUYER",
                            "BUYER_WITHDREW",
                            "CLOSED", "买家主动撤回售后申请");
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
                    var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), buyer.userId(), "BUYER",
                            "RETURN_SHIPPED",
                            "RETURN_IN_TRANSIT", command.carrier() + ":" + command.trackingNo());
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
            var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), returnInspector.userId(), "MERCHANT",
                    approved ? "RETURN_INSPECTED" : "RETURN_INSPECT_REJECTED",
                    approved ? "APPROVED" : "REJECTED", command.note());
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
            var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), refundRequester.userId(), role,
                    "REFUND_REQUESTED", "REFUNDING",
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
                    require(order.state().equals("PAYMENT_EXCEPTION"), "ORDER_NOT_PAYMENT_EXCEPTION");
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
                        var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), financeOperator.userId(),
                                "PLATFORM", "REFUND_CANCELLED", "CLOSED", reason);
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
                    if ("REFUND_REQUESTED".equals(entry.action())) {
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
        var order = tx.getForUpdate(TradeOrder.class, refund.orderId());
        var payment = tx.getForUpdate(PaymentOrder.class, refund.paymentId());
        refund = tx.getForUpdate(RefundOrder.class, refund.id());
        require(amount == refund.amountCents(), "REFUND_FACT_MISMATCH");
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
        Instant now = caseSupport.now();
        Instant effectiveRefundedAt = providerRefundedAt != null ? providerRefundedAt : now;
        var next = directApproverId != null
                ? refund.confirm(external, amount, now, directApproverId, effectiveRefundedAt, effectiveChannel)
                : refund.confirmChannel(external, amount, now, effectiveRefundedAt);
        tx.save(payment.refund(next.amountCents()), payment.version());
        TradeOrder updatedOrder;
        Map<String, Map<String, Integer>> cancelledReadyByShipment = Map.of();
        if (refund.afterSalesId() != null) {
            var after = tx.getForUpdate(AfterSalesCase.class, refund.afterSalesId());
            var confirmedQuantities = after.allocation().quantities();
            var quotaByStockId = RefundFulfillmentAllocation.returnAllowanceByStock(order, confirmedQuantities);
            var fulfillment = RefundFulfillmentAllocation.empty();
            if (after.type().equals("REFUND_ONLY")) {
                fulfillment = RefundFulfillmentAllocation.forRefundOnly(order, confirmedQuantities,
                        readyPickupQuantities(tx, order));
                cancelledReadyByShipment = fulfillment.cancelledByShipment();
            }
            // 严格全局锁序：TradeOrder -> PaymentOrder -> RefundOrder -> AfterSalesCase -> InventoryItem(ASC)
            // 遵守 R-T14：退款不自动加回在库可售数，仅登记可返仓退货配额供商家核验实物后调回。
            for (var quotaEntry : quotaByStockId.entrySet()) {
                var stock = tx.getForUpdate(InventoryItem.class, quotaEntry.getKey());
                tx.save(stock.recordRefundAllowance(quotaEntry.getValue()), stock.version());
            }
            updatedOrder = order.applyRefund(
                    order.refundBudget().confirm(after.allocation(), fulfillment.unshippedByLine(),
                            fulfillment.inTransitByLine()),
                    fulfillment.cancelledPickupByLine());
            tx.save(updatedOrder, order.version());
            var entry = new AfterSalesCase.TimelineEntry(caseSupport.now(), recordingActor.userId(),
                    recordingActor.userId().startsWith("system") ? "SYSTEM" : "PLATFORM", "REFUND_CONFIRMED",
                    "REFUNDED", external);
            tx.save(after.refunded(entry), after.version());
        } else {
            var budget = order.refundBudget();
            var allocation = new RefundBudget.Allocation(budget.heldQty(), budget.heldCents(), budget.freightHeld());
            updatedOrder = order.exceptionRefunded(budget.confirm(allocation));
            tx.save(updatedOrder, order.version());
            var inventory = reservations.apply(tx);
            var hold = inventory.lock(order.id());
            if (hold.isReserved())
                inventory.release(hold);
        }
        SupplierDispatchSettlement.onRefund(caseSupport, tx, recordingActor, updatedOrder);
        for (var cancelEntry : cancelledReadyByShipment.entrySet()) {
            var sh = tx.getForUpdate(Shipment.class, cancelEntry.getKey());
            var updatedSh = sh.reduceOrCancelReadyPickup(cancelEntry.getValue());
            if (updatedSh != sh) {
                tx.save(updatedSh, sh.version());
                if (updatedSh.state().equals("CANCELLED")) {
                    caseSupport.emit(tx, recordingActor, "PickupCancelled", updatedSh);
                }
            }
        }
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
    private Map<String, Map<String, Integer>> readyPickupQuantities(ReadRepository tx, TradeOrder order) {
        if (order.delivery().method() != DeliveryMethod.PICKUP) {
            return Map.of();
        }
        var quantitiesByShipment = new HashMap<String, Map<String, Integer>>();
        String cursor = null;
        do {
            var page = tx.query(Shipment.class,
                    new Repository.Query(order.ownerId(), order.merchantId(), "READY", cursor, 100));
            for (var sh : page) {
                if (sh.orderId().equals(order.id())
                        && sh.method() == DeliveryMethod.PICKUP
                        && sh.state().equals("READY")) {
                    quantitiesByShipment.put(sh.id(), sh.quantities());
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return quantitiesByShipment;
    }
    private List<AfterSalesCase> listOpenCasesForOrder(ReadRepository tx, TradeOrder order) {
        var result = new ArrayList<AfterSalesCase>();
        String cursor = null;
        do {
            var page = tx.query(AfterSalesCase.class, new Repository.Query(order.ownerId(), null, null, cursor, 100));
            for (var ac : page) {
                if (ac.orderId().equals(order.id()) && !TERMINAL_CASE_STATES.contains(ac.state())) {
                    result.add(ac);
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return result;
    }
}
