package com.yifulu.market.domain.trade.model.aggregate;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 一单一商家一场景，付款/履约/售后用独立事实表达。交易状态不承载所有枚举组合。 */
@AggregateCode("TradeOrder")
public record TradeOrder(String id, long version, String ownerId, String merchantId, String scene,
        List<OrderLine> lines,
        long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef,
        String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received,
        RefundBudget refundBudget, Instant createdAt, Instant expiresAt, String sellerType) implements Aggregate {
    public TradeOrder {
        lines = List.copyOf(lines);
        require(!lines.isEmpty() && lines.size() <= 50, "INVALID_ORDER_LINES");
        require(lines.stream().map(OrderLine::lineId).distinct().count() == lines.size(), "DUPLICATE_ORDER_LINE");
        Checks.amount(goodsCents);
        Checks.amount(freightCents);
        Checks.amount(totalCents);
        require(lines.stream().mapToLong(OrderLine::goodsCents).reduce(0L, Checks::addAmount) == goodsCents,
                "ORDER_AMOUNT_MISMATCH");
        require(Checks.addAmount(goodsCents, freightCents) == totalCents, "ORDER_AMOUNT_MISMATCH");
        MarketScene.parse(scene);
        sellerType = sellerType == null ? "" : sellerType.strip();
        shipped = Map.copyOf(shipped);
        received = Map.copyOf(received);
        Checks.notNull(refundBudget, "REFUND_BUDGET");
        for (var line : lines) {
            int s = shipped.getOrDefault(line.lineId(), 0), r = received.getOrDefault(line.lineId(), 0);
            int u = refundBudget.unshippedRefundedQty().getOrDefault(line.lineId(), 0);
            int t = refundBudget.inTransitRefundedQty().getOrDefault(line.lineId(), 0);
            require(s >= 0 && u >= 0 && t >= 0 && s + u <= line.quantity() && r >= 0 && r + t <= s,
                    "FULFILLMENT_INVARIANT");
        }
        require(Checks.addAmount(refundBudget.held(), refundBudget.refunded()) <= totalCents, "REFUND_AMOUNT_EXCEEDED");
    }
    public TradeOrder(String id, long version, String ownerId, String merchantId, String scene,
            List<OrderLine> lines,
            long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef,
            String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received,
            RefundBudget refundBudget, Instant createdAt, Instant expiresAt) {
        this(id, version, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents, delivery, payeeRef,
                state, paymentState, shipped, received, refundBudget, createdAt, expiresAt, "");
    }
    public MarketScene sceneEnum() {
        return MarketScene.parse(scene);
    }
    public OrderLine line(String id) {
        return lines.stream().filter(x -> x.lineId().equals(id)).findFirst()
                .orElseThrow(() -> new BusinessException("INVALID_ORDER_LINE"));
    }
    private TradeOrder copy(String st, String pay, Map<String, Integer> s, Map<String, Integer> r,
            RefundBudget budget) {
        return new TradeOrder(id, version + 1, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents,
                delivery, payeeRef, st, pay, s, r, budget, createdAt, expiresAt, sellerType);
    }
    public boolean acceptsPaymentAt(Instant paidAt) {
        return (state.equals("PENDING_PAYMENT") || state.equals("CLOSING")) && !paidAt.isAfter(expiresAt);
    }
    public TradeOrder paid() {
        require((state.equals("PENDING_PAYMENT") || state.equals("CLOSING")) && paymentState.equals("UNPAID"),
                "ORDER_NOT_PAYABLE");
        return copy("ACTIVE", "PAID", shipped, received, refundBudget);
    }
    public TradeOrder extendDeadline(Instant candidateExpiresAt) {
        require(state.equals("PENDING_PAYMENT") && paymentState.equals("UNPAID"), "ORDER_NOT_PAYABLE");
        Checks.notNull(candidateExpiresAt, "EXPIRES_AT");
        if (!candidateExpiresAt.isAfter(expiresAt))
            return this;
        return new TradeOrder(id, version + 1, ownerId, merchantId, scene, lines, goodsCents, freightCents, totalCents,
                delivery, payeeRef, state, paymentState, shipped, received, refundBudget, createdAt,
                candidateExpiresAt, sellerType);
    }
    public TradeOrder paymentException() {
        require(!paymentState.equals("PAID"), "ORDER_ALREADY_PAID");
        return copy("PAYMENT_EXCEPTION", "CAPTURED_EXCEPTION", shipped, received, refundBudget);
    }
    public TradeOrder closing() {
        require(state.equals("PENDING_PAYMENT"), "ORDER_NOT_CANCELLABLE");
        return copy("CLOSING", paymentState, shipped, received, refundBudget);
    }
    public TradeOrder cancel() {
        require((state.equals("PENDING_PAYMENT") || state.equals("CLOSING")) && paymentState.equals("UNPAID"),
                "ORDER_NOT_CANCELLABLE");
        return copy("CANCELLED", paymentState, shipped, received, refundBudget);
    }
    public int shippableQuantity(String lineId) {
        return Math.max(0, line(lineId).quantity() - shipped.getOrDefault(lineId, 0)
                - refundBudget.unshippedRefundedQty().getOrDefault(lineId, 0)
                - refundBudget.frozenAt(lineId, RefundBudget.UNSHIPPED));
    }
    /** The parcel's own outstanding quantity excludes receipts and refunds already attributed to it. */
    public int receivableQuantity(String lineId, String shipmentId, int parcelOutstanding) {
        int outstanding = shipped.getOrDefault(lineId, 0) - received.getOrDefault(lineId, 0)
                - refundBudget.inTransitRefundedQty().getOrDefault(lineId, 0);
        return Math.max(0, Math.min(outstanding, parcelOutstanding - refundBudget.frozenAt(lineId, shipmentId)));
    }
    public TradeOrder ship(Map<String, Integer> quantities) {
        require(state.equals("ACTIVE") && paymentState.equals("PAID"), "ORDER_NOT_FULFILLABLE");
        require(refundBudget.held() == 0, "AFTERSALES_BLOCKS_NEW_SHIPMENT");
        require(!quantities.isEmpty(), "EMPTY_SHIPMENT");
        var next = new TreeMap<>(shipped);
        quantities.forEach((id, qty) -> {
            Checks.qty(qty);
            require(qty <= shippableQuantity(id), "OVERSHIP");
            int total = Math.addExact(next.getOrDefault(id, 0), qty);
            next.put(id, total);
        });
        return copy(state, paymentState, next, received, refundBudget);
    }
    public TradeOrder receiveDelta(Map<String, Integer> delta) {
        require(refundBudget.pendingAttribution().isEmpty() || delta.entrySet().stream()
                .noneMatch(entry -> entry.getValue() != null && entry.getValue() > 0
                        && refundBudget.pendingQuantity(entry.getKey()) > 0),
                "HISTORICAL_REFUND_SOURCE_REQUIRED");
        return receiveChecked(delta);
    }
    public TradeOrder receiveDelta(Map<String, Integer> delta, String parcelId, Map<String, Integer> quantities,
            Map<String, Integer> priorReceived, Map<String, Integer> parcelRefunds) {
        delta.forEach((line, count) -> {
            int outstanding = quantities.getOrDefault(line, 0) - priorReceived.getOrDefault(line, 0)
                    - parcelRefunds.getOrDefault(line, 0);
            require(count != null && count <= receivableQuantity(line, parcelId, outstanding), "OVER_RECEIPT");
        });
        return receiveChecked(delta);
    }
    private TradeOrder receiveChecked(Map<String, Integer> delta) {
        require(state.equals("ACTIVE"), "ORDER_NOT_ACTIVE");
        require(paymentState.equals("PAID"), "ORDER_NOT_PAID");
        require(refundBudget.held() == 0, "AFTERSALES_BLOCKS_RECEIPT");
        var next = new TreeMap<>(received);
        delta.forEach((id, qty) -> {
            require(qty != null && qty >= 0, "NEGATIVE_RECEIPT_DELTA");
            line(id);
            int total = Math.addExact(next.getOrDefault(id, 0), qty);
            int maxReceivable = shipped.getOrDefault(id, 0) - refundBudget.inTransitRefundedQty().getOrDefault(id, 0);
            require(total <= maxReceivable, "OVER_RECEIPT");
            next.put(id, total);
        });
        boolean complete = refundBudget.pendingAttribution().isEmpty() && lines.stream()
                .allMatch(l -> next.getOrDefault(l.lineId(), 0)
                        + refundBudget.unshippedRefundedQty().getOrDefault(l.lineId(), 0)
                        + refundBudget.inTransitRefundedQty().getOrDefault(l.lineId(), 0) >= l.quantity());
        return copy(complete ? "COMPLETED" : state, paymentState, shipped, next, refundBudget);
    }
    public TradeOrder budget(RefundBudget budget) {
        return applyRefund(budget, Map.of());
    }
    public TradeOrder applyRefund(RefundBudget budget, Map<String, Integer> cancelledReadyShipped) {
        var nextShipped = new TreeMap<>(shipped);
        if (cancelledReadyShipped != null) {
            cancelledReadyShipped.forEach((id, cut) -> {
                if (cut != null && cut > 0) {
                    line(id);
                    int updated = nextShipped.getOrDefault(id, 0) - cut;
                    require(updated >= received.getOrDefault(id, 0)
                            + budget.inTransitRefundedQty().getOrDefault(id, 0), "FULFILLMENT_INVARIANT");
                    if (updated == 0)
                        nextShipped.remove(id);
                    else
                        nextShipped.put(id, updated);
                }
            });
        }
        boolean settled = budget.pendingAttribution().isEmpty() && budget.held() == 0
                && lines.stream().allMatch(l -> received.getOrDefault(l.lineId(), 0)
                        + budget.unshippedRefundedQty().getOrDefault(l.lineId(), 0)
                        + budget.inTransitRefundedQty().getOrDefault(l.lineId(), 0) >= l.quantity());
        String nextState = budget.pendingAttribution().isEmpty() && budget.refunded() == totalCents
                ? "CLOSED"
                : (settled && state.equals("ACTIVE") ? "COMPLETED" : state);
        return copy(nextState, paymentState, nextShipped, received, budget);
    }
    public TradeOrder exceptionRefunded(RefundBudget budget) {
        require(state.equals("PAYMENT_EXCEPTION") && budget.refunded() == totalCents && budget.held() == 0,
                "EXCEPTION_REFUND_INCOMPLETE");
        return copy("CANCELLED", "REFUNDED_EXCEPTION", shipped, received, budget);
    }
    public String fulfillmentState() {
        long shippedQuantity = shipped.values().stream().mapToLong(Integer::longValue).sum();
        if (shippedQuantity == 0)
            return "NOT_SHIPPED";
        long targetQuantity = lines.stream().mapToLong(line -> line.quantity()
                - refundBudget.unshippedRefundedQty().getOrDefault(line.lineId(), 0)).sum();
        if (shippedQuantity < targetQuantity)
            return "PARTIALLY_SHIPPED";
        long receivedQuantity = received.values().stream().mapToLong(Integer::longValue).sum();
        long refundedInTransit = refundBudget.inTransitRefundedQty().values().stream().mapToLong(Integer::longValue)
                .sum();
        return receivedQuantity > 0 && receivedQuantity + refundedInTransit == targetQuantity ? "RECEIVED" : "SHIPPED";
    }
}
