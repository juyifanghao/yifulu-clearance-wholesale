package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.fulfillment.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.Shipment;
import com.yifulu.market.domain.inventory.InventoryItem;
import com.yifulu.market.domain.merchant.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.domain.payment.*;
import com.yifulu.market.domain.aftersales.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
public final class AfterSalesCases {
    private static final Set<String> TERMINAL_CASE_STATES = Set.of("CLOSED", "REFUNDED");
    private final CaseSupport s;
    public AfterSalesCases(CaseSupport s) {
        this.s = s;
    }
    public AfterSalesCase open(Actor a, String key, Commands.AfterSalesOpen c) {
        return s.write(a, "OpenAfterSalesCase", key, c, AfterSalesCase.class,
                tx -> s.owner(a, tx.get(TradeOrder.class, c.orderId())), tx -> {
                    s.lockActiveUser(tx, a);
                    var order = tx.getForUpdate(TradeOrder.class, c.orderId());
                    require(order.paymentState().equals("PAID"), "ORDER_NOT_PAID");
                    require(Set.of("REFUND_ONLY", "RETURN_REFUND").contains(c.type()), "INVALID_AFTERSALES_TYPE");
                    require(c.quantities() != null && !c.quantities().isEmpty(), "EMPTY_REFUND");
                    s.evidence(tx, a, c.evidenceIds());
                    for (String id : c.evidenceIds())
                        require(tx.get(com.yifulu.market.domain.operations.Records.Evidence.class, id).purpose()
                                .equals("AFTERSALES"), "WRONG_EVIDENCE_PURPOSE");
                    if (c.includeFreight())
                        require(order.shipped().values().stream().allMatch(v -> v == 0)
                                && c.quantities().entrySet().stream().mapToInt(Map.Entry::getValue).sum() == order
                                        .lines().stream().mapToInt(OrderLine::quantity).sum(),
                                "FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER");
                    var openReturnHeldByLine = new HashMap<String, Integer>();
                    var openRefundOnlyHeldByLine = new HashMap<String, Integer>();
                    for (var openCase : listOpenCasesForOrder(tx, order)) {
                        var targetMap = openCase.type().equals("RETURN_REFUND")
                                ? openReturnHeldByLine
                                : openRefundOnlyHeldByLine;
                        openCase.allocation().quantities().forEach((lid, q) -> targetMap.merge(lid, q, Math::addExact));
                    }
                    c.quantities().forEach((id, rawQty) -> {
                        int qty = Checks.qty(rawQty);
                        var line = order.line(id);
                        int ordered = line.quantity();
                        int received = order.received().getOrDefault(id, 0);
                        int paidTotal = order.refundBudget().paidQty().getOrDefault(id, 0);
                        int paidUnshipped = order.refundBudget().unshippedRefundedQty().getOrDefault(id, 0);
                        int paidInTransit = order.refundBudget().inTransitRefundedQty().getOrDefault(id, 0);
                        int paidPostReceipt = Math.max(0, paidTotal - paidUnshipped - paidInTransit);
                        if (c.type().equals("RETURN_REFUND")) {
                            int openReturnHeld = openReturnHeldByLine.getOrDefault(id, 0);
                            int openRefundOnlyHeld = openRefundOnlyHeldByLine.getOrDefault(id, 0);
                            int preReceiptPool = Math.max(0, ordered - received - paidUnshipped - paidInTransit);
                            int postReceiptHeld = openReturnHeld + Math.max(0, openRefundOnlyHeld - preReceiptPool);
                            int receivedAvailable = Math.max(0, received - paidPostReceipt - postReceiptHeld);
                            require(qty <= receivedAvailable, "RETURN_QUANTITY_EXCEEDS_RECEIPT");
                        }
                    });
                    var reserved = order.refundBudget().reserve(order.lines(), c.quantities(), c.includeFreight(),
                            order.freightCents());
                    var next = order.budget(reserved.budget());
                    tx.save(next, order.version());
                    var entry = new AfterSalesCase.TimelineEntry(s.now(), a.userId(), "BUYER", "OPENED", "APPLIED",
                            c.reason());
                    var after = new AfterSalesCase(s.id("as"), 0, a.userId(), order.merchantId(), order.id(), c.type(),
                            reserved.allocation(), c.reason(), c.evidenceIds(), "APPLIED", "", null, null, s.now(),
                            s.now().plus(s.settings.afterSalesReviewTtl()), List.of(entry));
                    tx.save(after, -1);
                    s.emit(tx, a, "AfterSalesOpened", after);
                    return after;
                });
    }
    public AfterSalesCase review(Actor a, String key, Commands.AfterSalesReview c) {
        return s.write(a, "ReviewAfterSales", key, c, AfterSalesCase.class, tx -> {
            var after = tx.get(AfterSalesCase.class, c.afterSalesId());
            if (after.state().equals("DISPUTED")) {
                s.platform(tx, a, "platform.aftersales.decide");
                require(!after.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, after.merchantId()),
                        "SELF_ARBITRATION_FORBIDDEN");
            } else {
                s.merchant(tx, a, after.merchantId(), "merchant.aftersales.review");
                require(!after.ownerId().equals(a.userId()), "SELF_APPROVAL_FORBIDDEN");
            }
        }, tx -> {
            var peek = tx.get(AfterSalesCase.class, c.afterSalesId());
            TradeOrder lockedOrder = !c.approve() ? tx.getForUpdate(TradeOrder.class, peek.orderId()) : null;
            var old = tx.getForUpdate(AfterSalesCase.class, c.afterSalesId());
            boolean isPlatform = old.state().equals("DISPUTED");
            if (isPlatform) {
                s.platform(tx, a, "platform.aftersales.decide");
                require(!old.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, old.merchantId()),
                        "SELF_ARBITRATION_FORBIDDEN");
            } else {
                s.merchant(tx, a, old.merchantId(), "merchant.aftersales.review");
                require(!old.ownerId().equals(a.userId()), "SELF_APPROVAL_FORBIDDEN");
            }
            var entry = new AfterSalesCase.TimelineEntry(s.now(), a.userId(), isPlatform ? "PLATFORM" : "MERCHANT",
                    isPlatform
                            ? (c.approve() ? "PLATFORM_ARBITRATED_APPROVE" : "PLATFORM_ARBITRATED_REJECT")
                            : (c.approve() ? "MERCHANT_APPROVED" : "MERCHANT_REJECTED"),
                    old.state(), c.reason());
            var next = old.review(c.approve(), c.reason(), s.now().plus(s.settings.afterSalesReviewTtl()), entry);
            if (next.state().equals("CLOSED")) {
                var order = lockedOrder;
                tx.save(order.budget(order.refundBudget().release(old.allocation())), order.version());
            }
            tx.save(next, old.version());
            String eventName = c.approve()
                    ? "AfterSalesApproved"
                    : next.state().equals("CLOSED") ? "AfterSalesClosed" : "AfterSalesRejected";
            s.emit(tx, a, eventName, next);
            return next;
        });
    }
    public AfterSalesCase dispute(Actor a, String key, Commands.AfterSalesDispute c) {
        return s.write(a, "DisputeAfterSales", key, c, AfterSalesCase.class,
                tx -> s.owner(a, tx.get(AfterSalesCase.class, c.afterSalesId())), tx -> {
                    s.lockActiveUser(tx, a);
                    var old = tx.getForUpdate(AfterSalesCase.class, c.afterSalesId());
                    require(s.now().isBefore(old.reviewDeadline()), "DISPUTE_WINDOW_EXPIRED");
                    var entry = new AfterSalesCase.TimelineEntry(s.now(), a.userId(), "BUYER", "BUYER_DISPUTED",
                            "DISPUTED", c.reason());
                    var next = old.dispute(c.reason(), entry);
                    tx.save(next, old.version());
                    s.emit(tx, a, "TradeDisputeOpened", next);
                    return next;
                });
    }
    public AfterSalesCase withdraw(Actor a, String key, Commands.AfterSalesId c) {
        return s.write(a, "WithdrawAfterSales", key, c, AfterSalesCase.class,
                tx -> s.owner(a, tx.get(AfterSalesCase.class, c.afterSalesId())), tx -> {
                    s.lockActiveUser(tx, a);
                    var peek = tx.get(AfterSalesCase.class, c.afterSalesId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var old = tx.getForUpdate(AfterSalesCase.class, c.afterSalesId());
                    var entry = new AfterSalesCase.TimelineEntry(s.now(), a.userId(), "BUYER", "BUYER_WITHDREW",
                            "CLOSED", "买家主动撤回售后申请");
                    var next = old.withdraw(entry);
                    tx.save(order.budget(order.refundBudget().release(old.allocation())), order.version());
                    tx.save(next, old.version());
                    s.emit(tx, a, "AfterSalesClosed", next);
                    return next;
                });
    }
    public AfterSalesCase returnGoods(Actor a, String key, Commands.ReturnGoods c) {
        return s.write(a, "SubmitReturnShipment", key, c, AfterSalesCase.class,
                tx -> s.owner(a, tx.get(AfterSalesCase.class, c.afterSalesId())), tx -> {
                    s.lockActiveUser(tx, a);
                    var old = tx.getForUpdate(AfterSalesCase.class, c.afterSalesId());
                    var entry = new AfterSalesCase.TimelineEntry(s.now(), a.userId(), "BUYER", "RETURN_SHIPPED",
                            "RETURN_IN_TRANSIT", c.carrier() + ":" + c.trackingNo());
                    var next = old.returnGoods(c.carrier(), c.trackingNo(), entry);
                    tx.save(next, old.version());
                    s.emit(tx, a, "ReturnGoodsShipped", next);
                    return next;
                });
    }
    public AfterSalesCase inspect(Actor a, String key, Commands.ReturnInspect c) {
        return s.write(a, "InspectReturnedGoods", key, c, AfterSalesCase.class, tx -> {
            var after = tx.get(AfterSalesCase.class, c.afterSalesId());
            s.merchant(tx, a, after.merchantId(), "merchant.aftersales.review");
            require(!after.ownerId().equals(a.userId()), "SELF_APPROVAL_FORBIDDEN");
        }, tx -> {
            var old = tx.getForUpdate(AfterSalesCase.class, c.afterSalesId());
            boolean approved = c.approved() == null || c.approved();
            var entry = new AfterSalesCase.TimelineEntry(s.now(), a.userId(), "MERCHANT",
                    approved ? "RETURN_INSPECTED" : "RETURN_INSPECT_REJECTED",
                    approved ? "APPROVED" : "REJECTED", c.note());
            var next = old.inspectReturn(approved, c.note(), s.now().plus(s.settings.afterSalesReviewTtl()), entry);
            tx.save(next, old.version());
            s.emit(tx, a, approved ? "ReturnedGoodsInspected" : "AfterSalesRejected", next);
            return next;
        });
    }
    public RefundOrder requestRefund(Actor a, String key, Commands.AfterSalesId c) {
        return s.write(a, "RequestRefund", key, c, RefundOrder.class, tx -> {
            var after = tx.get(AfterSalesCase.class, c.afterSalesId());
            if (s.hasMerchantPermission(tx, a, after.merchantId(), "merchant.refund.request")) {
                require(!after.ownerId().equals(a.userId()), "SELF_APPROVAL_FORBIDDEN");
            } else {
                s.platform(tx, a, "platform.payment.verify");
                require(!after.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, after.merchantId()),
                        "MAKER_CHECKER_REQUIRED");
            }
        }, tx -> {
            var after = tx.getForUpdate(AfterSalesCase.class, c.afterSalesId());
            String refundId = "refund_" + after.id();
            var previous = tx.find(RefundOrder.class, refundId);
            if (previous.isPresent())
                return previous.get();
            var order = tx.get(TradeOrder.class, after.orderId());
            var payment = tx.get(PaymentOrder.class, "pay_" + order.id());
            require(payment.state().equals("SUCCEEDED"), "PAYMENT_NOT_CONFIRMED");
            String role = s.hasMerchantPermission(tx, a, after.merchantId(), "merchant.refund.request")
                    ? "MERCHANT"
                    : "PLATFORM";
            var entry = new AfterSalesCase.TimelineEntry(s.now(), a.userId(), role, "REFUND_REQUESTED", "REFUNDING",
                    refundId);
            var pending = after.refundRequested(entry);
            var refund = RefundOrder.requested(refundId, after.ownerId(), after.merchantId(), after.orderId(),
                    payment.id(), after.id(), after.allocation().total(), a.userId());
            tx.save(refund, -1);
            tx.save(pending, after.version());
            s.emit(tx, a, "RefundRequested", refund);
            return refund;
        });
    }
    public RefundOrder resolveLatePayment(Actor a, String key, Commands.LatePaymentRefund c) {
        return s.write(a, "ReverseLatePayment", key, c, RefundOrder.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    Checks.text(c.reason(), "REASON", 1000);
                    var order = tx.getForUpdate(TradeOrder.class, c.orderId());
                    require(order.state().equals("PAYMENT_EXCEPTION"), "ORDER_NOT_PAYMENT_EXCEPTION");
                    require(!order.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, order.merchantId()),
                            "MAKER_CHECKER_REQUIRED");
                    String id = "late_" + order.id();
                    var previous = tx.findForUpdate(RefundOrder.class, id);
                    if (previous.isPresent())
                        return previous.get();
                    var payment = tx.get(PaymentOrder.class, "pay_" + order.id());
                    require(payment.state().equals("SUCCEEDED"), "PAYMENT_NOT_CONFIRMED");
                    var qty = new TreeMap<String, Integer>();
                    order.lines().forEach(l -> qty.put(l.lineId(), l.quantity()));
                    var allocation = order.refundBudget().reserve(order.lines(), qty, order.freightCents() > 0,
                            order.freightCents());
                    tx.save(order.budget(allocation.budget()), order.version());
                    var refund = RefundOrder.requested(id, order.ownerId(), order.merchantId(), order.id(),
                            payment.id(), null, order.totalCents(), a.userId());
                    tx.save(refund, -1);
                    s.emit(tx, a, "LatePaymentRefundRequested", refund);
                    return refund;
                });
    }
    public RefundOrder confirmRefund(Actor a, String key, Commands.RefundConfirm c) {
        Commands.RefundConfirm normalized = c != null && c.externalReference() != null
                ? new Commands.RefundConfirm(c.refundId(), c.externalReference().trim(), c.amountCents(),
                        c.refundedAt())
                : c;
        return s.write(a, "ConfirmRefundFact", key, normalized, RefundOrder.class,
                tx -> s.platform(tx, a, "platform.payment.verify"), tx -> {
                    Checks.notNull(normalized, "REFUND_CONFIRM");
                    String external = Checks.text(normalized.externalReference(), "REFUND_REFERENCE", 160);
                    var refundPeek = tx.get(RefundOrder.class, normalized.refundId());
                    tx.getForUpdate(TradeOrder.class, refundPeek.orderId());
                    var payment = tx.getForUpdate(PaymentOrder.class, refundPeek.paymentId());
                    var refund = tx.getForUpdate(RefundOrder.class, normalized.refundId());
                    requireIndependentApprover(tx, a, refund);
                    require(payment.channel().equals("BANK")
                            || (!s.settings.liveMode() && payment.channel().equals("TEST")),
                            "REFUND_CHANNEL_ADAPTER_REQUIRED");
                    if (payment.channel().equals("BANK") && s.settings.liveMode()) {
                        require(normalized.refundedAt() != null, "INVALID_REFUND_TIME");
                    }
                    if (normalized.refundedAt() != null) {
                        require(!normalized.refundedAt().isAfter(s.now().plusSeconds(300)), "INVALID_REFUND_TIME");
                        require(payment.paidAt() == null || !normalized.refundedAt().isBefore(payment.paidAt()),
                                "INVALID_REFUND_TIME");
                    }
                    Instant providerRefundedAt = normalized.refundedAt() != null ? normalized.refundedAt() : s.now();
                    return applyRefundFact(tx, a, refund, normalized.amountCents(), external, a.userId(),
                            providerRefundedAt);
                });
    }
    void requireIndependentApprover(Repository tx, Actor a, RefundOrder refund) {
        require(!refund.ownerId().equals(a.userId()) && !s.isMerchantMember(tx, a, refund.merchantId()),
                "MAKER_CHECKER_REQUIRED");
        require(refund.requestedBy().isEmpty() || !refund.requestedBy().equals(a.userId()), "MAKER_CHECKER_REQUIRED");
        if (refund.requestedBy().isEmpty() && refund.afterSalesId() != null && !refund.afterSalesId().isBlank()) {
            tx.find(AfterSalesCase.class, refund.afterSalesId()).ifPresent(afterCase -> {
                String latestRequester = null;
                for (var entry : afterCase.timeline()) {
                    if ("REFUND_REQUESTED".equals(entry.action())) {
                        latestRequester = entry.actorId();
                    }
                }
                if (latestRequester != null) {
                    require(!latestRequester.equals(a.userId()), "MAKER_CHECKER_REQUIRED");
                }
            });
        }
    }
    RefundOrder applyRefundFact(Repository tx, Actor a, RefundOrder refund, long amount, String external) {
        return applyRefundFact(tx, a, refund, amount, external, null, s.now());
    }
    RefundOrder applyRefundFact(Repository tx, Actor a, RefundOrder refund, long amount, String external,
            Instant providerRefundedAt) {
        return applyRefundFact(tx, a, refund, amount, external, null, providerRefundedAt);
    }
    private RefundOrder applyRefundFact(Repository tx, Actor a, RefundOrder refund, long amount, String external,
            String directApproverId, Instant providerRefundedAt) {
        external = Checks.text(external, "REFUND_REFERENCE", 160);
        var order = tx.getForUpdate(TradeOrder.class, refund.orderId());
        var payment = tx.getForUpdate(PaymentOrder.class, refund.paymentId());
        refund = tx.getForUpdate(RefundOrder.class, refund.id());
        require(amount == refund.amountCents(), "REFUND_FACT_MISMATCH");
        tx.claim("refundProvider", s.security.hash(payment.channel() + ":" + payment.payeeRef() + ":" + external),
                refund.id());
        if (refund.state().equals("SUCCEEDED")) {
            require(external.equals(refund.providerRefundNo()), "REFUND_REFERENCE_MISMATCH");
            return refund;
        }
        Instant now = s.now();
        Instant effectiveRefundedAt = providerRefundedAt != null ? providerRefundedAt : now;
        var next = directApproverId != null
                ? refund.confirm(external, amount, now, directApproverId, effectiveRefundedAt)
                : refund.confirmChannel(external, amount, now, effectiveRefundedAt);
        tx.save(payment.refund(next.amountCents()), payment.version());
        TradeOrder updatedOrder;
        var cancelledReadyByShipment = new TreeMap<String, Map<String, Integer>>();
        if (refund.afterSalesId() != null) {
            var after = tx.getForUpdate(AfterSalesCase.class, refund.afterSalesId());
            var unshippedDeltaByLine = new TreeMap<String, Integer>();
            var inTransitDeltaByLine = new TreeMap<String, Integer>();
            var cancelledReadyByLine = new TreeMap<String, Integer>();
            var quotaByStockId = new TreeMap<String, Integer>();
            for (var e : after.allocation().quantities().entrySet()) {
                String lineId = e.getKey();
                int confirmedQty = e.getValue();
                var line = order.line(lineId);
                if (confirmedQty > 0) {
                    quotaByStockId.merge(line.stockId(), confirmedQty, Math::addExact);
                }
            }
            if (after.type().equals("REFUND_ONLY")) {
                var readyShipments = listReadyPickupShipments(tx, order);
                for (var e : after.allocation().quantities().entrySet()) {
                    String lineId = e.getKey();
                    int confirmedQty = e.getValue();
                    var line = order.line(lineId);
                    int paidUnshipped = order.refundBudget().unshippedRefundedQty().getOrDefault(lineId, 0);
                    int paidInTransit = order.refundBudget().inTransitRefundedQty().getOrDefault(lineId, 0);
                    int shipped = order.shipped().getOrDefault(lineId, 0);
                    int received = order.received().getOrDefault(lineId, 0);
                    int genuinelyUnshipped = Math.max(0, line.quantity() - shipped - paidUnshipped);
                    int fromUnshipped = Math.min(confirmedQty, genuinelyUnshipped);
                    int rem = confirmedQty - fromUnshipped;
                    int fromReady = 0;
                    if (rem > 0) {
                        for (var sh : readyShipments) {
                            int shAvail = sh.quantities().getOrDefault(lineId, 0);
                            int cut = Math.min(rem, shAvail);
                            if (cut > 0) {
                                cancelledReadyByShipment.computeIfAbsent(sh.id(), k -> new TreeMap<>())
                                        .put(lineId, cut);
                                fromReady += cut;
                                rem -= cut;
                                if (rem == 0)
                                    break;
                            }
                        }
                    }
                    if (fromReady > 0) {
                        cancelledReadyByLine.put(lineId, fromReady);
                    }
                    int unshippedDelta = fromUnshipped + fromReady;
                    if (unshippedDelta > 0) {
                        unshippedDeltaByLine.put(lineId, unshippedDelta);
                    }
                    if (rem > 0) {
                        int inTransitAvail = Math.max(0, (shipped - fromReady) - received - paidInTransit);
                        int fromInTransit = Math.min(rem, inTransitAvail);
                        if (fromInTransit > 0) {
                            inTransitDeltaByLine.put(lineId, fromInTransit);
                        }
                    }
                }
            }
            // 严格全局锁序：TradeOrder -> PaymentOrder -> RefundOrder -> AfterSalesCase -> InventoryItem(ASC)
            // 遵守 R-T14：退款不自动加回在库可售数，仅登记可返仓退货配额供商家核验实物后调回。
            for (var quotaEntry : quotaByStockId.entrySet()) {
                var stock = tx.getForUpdate(InventoryItem.class, quotaEntry.getKey());
                tx.save(stock.recordRefundAllowance(quotaEntry.getValue()), stock.version());
            }
            updatedOrder = order.applyRefund(
                    order.refundBudget().confirm(after.allocation(), unshippedDeltaByLine, inTransitDeltaByLine),
                    cancelledReadyByLine);
            tx.save(updatedOrder, order.version());
            var entry = new AfterSalesCase.TimelineEntry(s.now(), a.userId(),
                    a.userId().startsWith("system") ? "SYSTEM" : "PLATFORM", "REFUND_CONFIRMED", "REFUNDED", external);
            tx.save(after.refunded(entry), after.version());
        } else {
            var budget = order.refundBudget();
            var allocation = new RefundBudget.Allocation(budget.heldQty(), budget.heldCents(), budget.freightHeld());
            updatedOrder = order.exceptionRefunded(budget.confirm(allocation));
            tx.save(updatedOrder, order.version());
            var hold = tx.getForUpdate(com.yifulu.market.domain.inventory.StockReservation.class, order.id());
            if (hold.state().equals("RESERVED")) {
                for (var e : new TreeMap<>(hold.quantities()).entrySet()) {
                    var stock = tx.getForUpdate(InventoryItem.class, e.getKey());
                    tx.save(stock.release(e.getValue()), stock.version());
                }
                tx.save(hold.release(), hold.version());
            }
        }
        syncSupplierDispatchesOnRefund(tx, a, updatedOrder);
        for (var cancelEntry : cancelledReadyByShipment.entrySet()) {
            var sh = tx.getForUpdate(Shipment.class, cancelEntry.getKey());
            var updatedSh = sh.reduceOrCancelReadyPickup(cancelEntry.getValue());
            if (updatedSh != sh) {
                tx.save(updatedSh, sh.version());
                if (updatedSh.state().equals("CANCELLED")) {
                    s.emit(tx, a, "PickupCancelled", updatedSh);
                }
            }
        }
        tx.save(next, refund.version());
        tx.findForUpdate(com.yifulu.market.domain.invoice.InvoiceRequest.class,
                InvoiceCases.invoiceIdForOrder(order.id()))
                .ifPresent(inv -> {
                    if (inv.state().equals("ISSUED") || inv.state().equals("RED_FLUSH_REQUIRED")) {
                        var flagged = inv.requireRedFlush("订单退款触发待红冲:" + next.id(), s.now());
                        tx.save(flagged, inv.version());
                        s.emit(tx, a, "InvoiceRedFlushRequired", flagged);
                    } else if (inv.state().equals("REQUESTED")) {
                        var rejected = inv.reject("订单发生退款，原开票申请已自动退回:" + next.id(), s.now());
                        tx.save(rejected, inv.version());
                        s.emit(tx, a, "InvoiceRejected", rejected);
                    }
                });
        // 已出库并签收的退货/破损退款不自动恢复库存，返仓再售须经独立质检上架流程；未出库或未核销自提退款已原位还原在库可售数。
        s.emit(tx, a, "RefundConfirmed", next);
        return next;
    }
    private List<Shipment> listReadyPickupShipments(ReadRepository tx, TradeOrder order) {
        if (order.delivery().method() != DeliveryMethod.PICKUP) {
            return List.of();
        }
        var result = new ArrayList<Shipment>();
        String cursor = null;
        do {
            var page = tx.query(Shipment.class,
                    new Repository.Query(order.ownerId(), order.merchantId(), "READY", cursor, 100));
            for (var sh : page) {
                if (sh.orderId().equals(order.id())
                        && sh.method() == DeliveryMethod.PICKUP
                        && sh.state().equals("READY")) {
                    result.add(sh);
                }
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        result.sort(Comparator.comparing(Shipment::id));
        return result;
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
    private void syncSupplierDispatchesOnRefund(Repository tx, Actor a, TradeOrder updatedOrder) {
        var supplierIds = new TreeSet<String>();
        for (var line : updatedOrder.lines()) {
            if (line.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !line.supplierId().isBlank())
                supplierIds.add(line.supplierId());
        }
        for (String supplierId : supplierIds) {
            var dispIdOpt = tx.claimOwner("orderSupplierDispatch", updatedOrder.id() + ":" + supplierId);
            if (dispIdOpt.isEmpty())
                continue;
            var dispatchOpt = tx.findForUpdate(FulfillmentDispatch.class, dispIdOpt.get());
            if (dispatchOpt.isEmpty())
                continue;
            var dispatch = dispatchOpt.get();
            var synced = dispatch.syncWithRefunded(updatedOrder.refundBudget().unshippedRefundedQty());
            if (synced != dispatch) {
                tx.save(synced, dispatch.version());
                s.emit(tx, a, synced.state().equals("CANCELLED")
                        ? "FulfillmentDispatchCancelled"
                        : "FulfillmentDispatchCompleted", synced);
            }
        }
    }
}
