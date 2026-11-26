package com.yifulu.market.domain.trade;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 一单一商家一场景，付款/履约/售后用独立事实表达。交易状态不承载所有枚举组合。 */
public record TradeOrder(String id, long version, String ownerId, String merchantId, String scene,
        List<OrderLine> lines,
        long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef,
        String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received,
        RefundBudget refundBudget, Instant createdAt, Instant expiresAt) implements Aggregate {
    public TradeOrder {
        lines = List.copyOf(lines);
        require(!lines.isEmpty() && lines.size() <= 50, "INVALID_ORDER_LINES");
        require(lines.stream().map(OrderLine::lineId).distinct().count() == lines.size(), "DUPLICATE_ORDER_LINE");
        require(lines.stream().mapToLong(OrderLine::goodsCents).reduce(0, Math::addExact) == goodsCents,
                "ORDER_AMOUNT_MISMATCH");
        require(Math.addExact(goodsCents, freightCents) == totalCents, "ORDER_AMOUNT_MISMATCH");
        Checks.amount(totalCents);
        MarketScene.parse(scene);
        shipped = Map.copyOf(shipped);
        received = Map.copyOf(received);
        Checks.notNull(refundBudget, "REFUND_BUDGET");
        for (var line : lines) {
            int s = shipped.getOrDefault(line.lineId(), 0), r = received.getOrDefault(line.lineId(), 0);
            require(s >= 0 && s <= line.quantity() && r >= 0 && r <= s, "FULFILLMENT_INVARIANT");
        }
        require(refundBudget.held() + refundBudget.refunded() <= totalCents, "REFUND_AMOUNT_EXCEEDED");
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
                delivery, payeeRef, st, pay, s, r, budget, createdAt, expiresAt);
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
                candidateExpiresAt);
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
    public TradeOrder ship(Map<String, Integer> quantities) {
        require(state.equals("ACTIVE") && paymentState.equals("PAID"), "ORDER_NOT_FULFILLABLE");
        require(refundBudget.held() == 0, "AFTERSALES_BLOCKS_NEW_SHIPMENT");
        require(!quantities.isEmpty(), "EMPTY_SHIPMENT");
        var next = new TreeMap<>(shipped);
        quantities.forEach((id, qty) -> {
            Checks.qty(qty);
            var line = line(id);
            int total = Math.addExact(next.getOrDefault(id, 0), qty);
            require(total <= line.quantity() - refundBudget.paidQty().getOrDefault(id, 0), "OVERSHIP");
            next.put(id, total);
        });
        return copy(state, paymentState, next, received, refundBudget);
    }
    public TradeOrder receiveDelta(Map<String, Integer> delta) {
        require(paymentState.equals("PAID"), "ORDER_NOT_PAID");
        var next = new TreeMap<>(received);
        delta.forEach((id, qty) -> {
            require(qty >= 0, "NEGATIVE_RECEIPT_DELTA");
            line(id);
            int total = Math.addExact(next.getOrDefault(id, 0), qty);
            require(total <= shipped.getOrDefault(id, 0), "OVER_RECEIPT");
            next.put(id, total);
        });
        boolean complete = lines.stream().allMatch(l -> next.getOrDefault(l.lineId(), 0)
                + refundBudget.paidQty().getOrDefault(l.lineId(), 0) >= l.quantity());
        return copy(state.equals("CLOSED") ? state : complete ? "COMPLETED" : state, paymentState, shipped, next,
                refundBudget);
    }
    public TradeOrder budget(RefundBudget budget) {
        boolean settled = budget.held() == 0 && lines.stream().allMatch(l -> received.getOrDefault(l.lineId(), 0)
                + budget.paidQty().getOrDefault(l.lineId(), 0) >= l.quantity());
        return copy(
                budget.refunded() == totalCents ? "CLOSED" : settled && state.equals("ACTIVE") ? "COMPLETED" : state,
                paymentState, shipped, received, budget);
    }
    public TradeOrder exceptionRefunded(RefundBudget budget) {
        require(state.equals("PAYMENT_EXCEPTION") && budget.refunded() == totalCents && budget.held() == 0,
                "EXCEPTION_REFUND_INCOMPLETE");
        return copy("CANCELLED", "REFUNDED_EXCEPTION", shipped, received, budget);
    }
    public String fulfillmentState() {
        if (received.values().stream().mapToInt(Integer::intValue).sum() == lines.stream().mapToInt(OrderLine::quantity)
                .sum())
            return "RECEIVED";
        int count = shipped.values().stream().mapToInt(Integer::intValue).sum();
        return count == 0
                ? "NOT_SHIPPED"
                : count == lines.stream().mapToInt(OrderLine::quantity).sum() ? "SHIPPED" : "PARTIALLY_SHIPPED";
    }
}
