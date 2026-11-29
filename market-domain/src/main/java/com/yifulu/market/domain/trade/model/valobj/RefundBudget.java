package com.yifulu.market.domain.trade.model.valobj;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import java.util.*;
import com.yifulu.market.types.*;
import static com.yifulu.market.types.BusinessException.require;
/** 退款金额与数量的预占账本；申请、驳回/撤回、渠道成功分别 reserve/release/confirm。 */
public record RefundBudget(Map<String, Integer> heldQty, Map<String, Integer> paidQty,
        Map<String, Long> heldCents, Map<String, Long> paidCents, long freightHeld, long freightPaid,
        Map<String, Integer> unshippedRefundedQty, Map<String, Integer> inTransitRefundedQty) {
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
        unshippedRefundedQty = unshippedRefundedQty == null ? Map.of() : Map.copyOf(unshippedRefundedQty);
        inTransitRefundedQty = inTransitRefundedQty == null ? Map.of() : Map.copyOf(inTransitRefundedQty);
        var keys = new HashSet<String>();
        keys.addAll(unshippedRefundedQty.keySet());
        keys.addAll(inTransitRefundedQty.keySet());
        for (String key : keys) {
            Integer uObj = unshippedRefundedQty.getOrDefault(key, 0);
            Integer tObj = inTransitRefundedQty.getOrDefault(key, 0);
            int uq = uObj == null ? -1 : uObj;
            int tq = tObj == null ? -1 : tObj;
            require(uq >= 0 && tq >= 0 && Math.addExact(uq, tq) <= paidQty.getOrDefault(key, 0),
                    "REFUND_BUDGET_INVARIANT");
        }
    }
    public RefundBudget(Map<String, Integer> heldQty, Map<String, Integer> paidQty,
            Map<String, Long> heldCents, Map<String, Long> paidCents, long freightHeld, long freightPaid,
            Map<String, Integer> unshippedRefundedQty) {
        this(heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid, unshippedRefundedQty, Map.of());
    }
    public RefundBudget(Map<String, Integer> heldQty, Map<String, Integer> paidQty,
            Map<String, Long> heldCents, Map<String, Long> paidCents, long freightHeld, long freightPaid) {
        this(heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid, Map.of(), Map.of());
    }
    public static RefundBudget empty() {
        return new RefundBudget(Map.of(), Map.of(), Map.of(), Map.of(), 0, 0, Map.of(), Map.of());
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
            int currentHeldQty = heldQty.getOrDefault(line.lineId(), 0);
            if (line.goodsCents() % line.quantity() != 0) {
                require(currentHeldQty == 0, "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS");
            }
            int remaining = line.quantity() - currentHeldQty - paidQty.getOrDefault(line.lineId(), 0);
            require(qty <= remaining, "REFUND_QUANTITY_EXCEEDED");
            long moneyRemaining = line.goodsCents() - heldCents.getOrDefault(line.lineId(), 0L)
                    - paidCents.getOrDefault(line.lineId(), 0L);
            // 非整除议价行已限制同时仅一笔在途售后；当无在途售后且本次清零全部剩余可退数量时结清分币尾差，确保多笔顺序退满 100% 金额。
            long proportional = Math.multiplyExact(line.goodsCents(), qty) / line.quantity();
            long amount = (currentHeldQty == 0 && qty == remaining)
                    ? moneyRemaining
                    : Math.min(moneyRemaining, proportional);
            require(amount > 0 && amount <= moneyRemaining, "REFUND_AMOUNT_EXCEEDED");
            hq.merge(line.lineId(), qty, Math::addExact);
            hc.merge(line.lineId(), amount, Math::addExact);
            amounts.put(line.lineId(), amount);
        }
        long freightAmount = freight ? freightTotal - freightHeld - freightPaid : 0;
        require(!freight || freightAmount > 0, "FREIGHT_ALREADY_REFUNDED");
        var allocation = new Allocation(requested, amounts, freightAmount);
        return new Reserved(new RefundBudget(hq, paidQty, hc, paidCents, freightHeld + freightAmount, freightPaid,
                unshippedRefundedQty, inTransitRefundedQty), allocation);
    }
    public RefundBudget release(Allocation value) {
        return move(value, false, Map.of(), Map.of());
    }
    public RefundBudget confirm(Allocation value) {
        return move(value, true, Map.of(), Map.of());
    }
    public RefundBudget confirm(Allocation value, Map<String, Integer> unshippedDelta) {
        return move(value, true, unshippedDelta == null ? Map.of() : unshippedDelta, Map.of());
    }
    public RefundBudget confirm(Allocation value, Map<String, Integer> unshippedDelta,
            Map<String, Integer> inTransitDelta) {
        return move(value, true,
                unshippedDelta == null ? Map.of() : unshippedDelta,
                inTransitDelta == null ? Map.of() : inTransitDelta);
    }
    private RefundBudget move(Allocation value, boolean paid, Map<String, Integer> unshippedDelta,
            Map<String, Integer> inTransitDelta) {
        var hq = new TreeMap<>(heldQty);
        var pq = new TreeMap<>(paidQty);
        var hc = new TreeMap<>(heldCents);
        var pc = new TreeMap<>(paidCents);
        var uq = new TreeMap<>(unshippedRefundedQty);
        var tq = new TreeMap<>(inTransitRefundedQty);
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
        if (paid) {
            var keys = new HashSet<String>();
            if (unshippedDelta != null)
                keys.addAll(unshippedDelta.keySet());
            if (inTransitDelta != null)
                keys.addAll(inTransitDelta.keySet());
            for (String id : keys) {
                Integer uObj = unshippedDelta == null ? 0 : unshippedDelta.getOrDefault(id, 0);
                Integer tObj = inTransitDelta == null ? 0 : inTransitDelta.getOrDefault(id, 0);
                int ud = uObj == null ? -1 : uObj;
                int td = tObj == null ? -1 : tObj;
                require(ud >= 0 && td >= 0 && Math.addExact(ud, td) <= value.quantities.getOrDefault(id, 0),
                        "REFUND_HOLD_MISMATCH");
                if (ud > 0)
                    uq.merge(id, ud, Math::addExact);
                if (td > 0)
                    tq.merge(id, td, Math::addExact);
            }
        }
        require(freightHeld >= value.freightCents, "REFUND_HOLD_MISMATCH");
        return new RefundBudget(hq, pq, hc, pc, freightHeld - value.freightCents,
                freightPaid + (paid ? value.freightCents : 0), uq, tq);
    }
}
