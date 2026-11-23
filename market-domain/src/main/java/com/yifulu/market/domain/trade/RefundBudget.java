package com.yifulu.market.domain.trade;
import java.util.*;
import com.yifulu.market.types.*;
import static com.yifulu.market.types.BusinessException.require;
/** 退款金额与数量的预占账本；申请、驳回/撤回、渠道成功分别 reserve/release/confirm。 */
public record RefundBudget(Map<String, Integer> heldQty, Map<String, Integer> paidQty,
        Map<String, Long> heldCents, Map<String, Long> paidCents, long freightHeld, long freightPaid) {
    public record Allocation(Map<String, Integer> quantities, Map<String, Long> cents, long freightCents) {
        public Allocation {
            quantities = Map.copyOf(quantities);
            cents = Map.copyOf(cents);
            Checks.amount(freightCents);
        }
        public long total() {
            long total = freightCents;
            for (long value : cents.values())
                total = Math.addExact(total, value);
            return total;
        }
    }
    public record Reserved(RefundBudget budget, Allocation allocation) {}
    public RefundBudget {
        heldQty = Map.copyOf(heldQty);
        paidQty = Map.copyOf(paidQty);
        heldCents = Map.copyOf(heldCents);
        paidCents = Map.copyOf(paidCents);
        Checks.amount(freightHeld);
        Checks.amount(freightPaid);
    }
    public static RefundBudget empty() {
        return new RefundBudget(Map.of(), Map.of(), Map.of(), Map.of(), 0, 0);
    }
    public long held() {
        return heldCents.values().stream().mapToLong(Long::longValue).sum() + freightHeld;
    }
    public long refunded() {
        return paidCents.values().stream().mapToLong(Long::longValue).sum() + freightPaid;
    }
    public Reserved reserve(List<OrderLine> lines, Map<String, Integer> requested, boolean freight, long freightTotal) {
        require(!requested.isEmpty(), "EMPTY_REFUND");
        var hq = new TreeMap<>(heldQty);
        var hc = new TreeMap<>(heldCents);
        var amounts = new TreeMap<String, Long>();
        for (var entry : requested.entrySet()) {
            var line = lines.stream().filter(x -> x.lineId().equals(entry.getKey())).findFirst()
                    .orElseThrow(() -> new BusinessException("INVALID_ORDER_LINE"));
            int qty = Checks.qty(entry.getValue());
            int remaining = line.quantity() - heldQty.getOrDefault(line.lineId(), 0)
                    - paidQty.getOrDefault(line.lineId(), 0);
            require(qty <= remaining, "REFUND_QUANTITY_EXCEEDED");
            long moneyRemaining = line.goodsCents() - heldCents.getOrDefault(line.lineId(), 0L)
                    - paidCents.getOrDefault(line.lineId(), 0L);
            // 完结该行剩余数量时退还尾差，否则向下取分；始终受剩余金额上界保护。
            long amount = qty == remaining
                    ? moneyRemaining
                    : Math.multiplyExact(line.goodsCents(), qty) / line.quantity();
            require(amount > 0 && amount <= moneyRemaining, "REFUND_AMOUNT_EXCEEDED");
            hq.merge(line.lineId(), qty, Math::addExact);
            hc.merge(line.lineId(), amount, Math::addExact);
            amounts.put(line.lineId(), amount);
        }
        long freightAmount = freight ? freightTotal - freightHeld - freightPaid : 0;
        require(!freight || freightAmount > 0, "FREIGHT_ALREADY_REFUNDED");
        var allocation = new Allocation(requested, amounts, freightAmount);
        return new Reserved(new RefundBudget(hq, paidQty, hc, paidCents, freightHeld + freightAmount, freightPaid),
                allocation);
    }
    public RefundBudget release(Allocation value) {
        return move(value, false);
    }
    public RefundBudget confirm(Allocation value) {
        return move(value, true);
    }
    private RefundBudget move(Allocation value, boolean paid) {
        var hq = new TreeMap<>(heldQty);
        var pq = new TreeMap<>(paidQty);
        var hc = new TreeMap<>(heldCents);
        var pc = new TreeMap<>(paidCents);
        value.quantities.forEach((id, qty) -> {
            require(hq.getOrDefault(id, 0) >= qty, "REFUND_HOLD_MISMATCH");
            hq.put(id, hq.get(id) - qty);
            if (paid)
                pq.merge(id, qty, Math::addExact);
        });
        value.cents.forEach((id, amount) -> {
            require(hc.getOrDefault(id, 0L) >= amount, "REFUND_HOLD_MISMATCH");
            hc.put(id, hc.get(id) - amount);
            if (paid)
                pc.merge(id, amount, Math::addExact);
        });
        require(freightHeld >= value.freightCents, "REFUND_HOLD_MISMATCH");
        return new RefundBudget(hq, pq, hc, pc, freightHeld - value.freightCents,
                freightPaid + (paid ? value.freightCents : 0));
    }
}
