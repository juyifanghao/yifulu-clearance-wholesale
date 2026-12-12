package com.yifulu.market.domain.trade.model.valobj;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;
/** 退款金额与数量的预占账本；申请、驳回/撤回、渠道成功分别 reserve/release/confirm。 */
public record RefundBudget(Map<String, Integer> heldQty, Map<String, Integer> paidQty,
        Map<String, Long> heldCents, Map<String, Long> paidCents, long freightHeld, long freightPaid,
        Map<String, Integer> unshippedRefundedQty, Map<String, Integer> inTransitRefundedQty,
        Map<String, Map<String, PendingLine>> pendingAttribution) {
    public static final String UNSHIPPED = "UNSHIPPED";
    public static final String RECEIVED = "RECEIVED";
    /** Source keys identify original parcels, unshipped goods or already received goods. */
    public record PendingLine(int quantity, Map<String, Integer> sources) {
        public PendingLine {
            Checks.qty(quantity);
            sources = Map.copyOf(sources);
            require(sources.values().stream().allMatch(n -> n > 0)
                    && (sources.isEmpty() || sources.values().stream().mapToLong(Integer::longValue).sum() >= quantity),
                    TradeErrorCode.INVALID_REFUND_ATTRIBUTION);
        }
        /** A paid fact contradicts the selected source. No parcel may absorb or release these units. */
        public static PendingLine conflicting(int quantity) {
            return new PendingLine(quantity, Map.of());
        }
        public int possible(String source) {
            return Math.min(quantity, sources.getOrDefault(source, 0));
        }
        PendingLine allocate(String source, int count) {
            require(count > 0 && count <= possible(source), TradeErrorCode.HISTORICAL_REFUND_QUANTITY_EXCEEDED);
            if (count == quantity)
                return null;
            var next = new TreeMap<>(sources);
            if (next.merge(source, -count, Integer::sum) == 0)
                next.remove(source);
            return new PendingLine(quantity - count, next);
        }
    }
    public RefundBudget(Map<String, Integer> heldQty, Map<String, Integer> paidQty,
            Map<String, Long> heldCents, Map<String, Long> paidCents, long freightHeld, long freightPaid,
            Map<String, Integer> unshippedRefundedQty, Map<String, Integer> inTransitRefundedQty) {
        this(heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid, unshippedRefundedQty,
                inTransitRefundedQty, Map.of());
    }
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
        var pending = new TreeMap<String, Map<String, PendingLine>>();
        if (pendingAttribution != null)
            pendingAttribution.forEach((id, lines) -> pending.put(id, Map.copyOf(lines)));
        pendingAttribution = Map.copyOf(pending);
        var keys = new HashSet<String>();
        pending.values().forEach(lines -> keys.addAll(lines.keySet()));
        keys.addAll(unshippedRefundedQty.keySet());
        keys.addAll(inTransitRefundedQty.keySet());
        for (String key : keys) {
            Integer unshippedCount = unshippedRefundedQty.getOrDefault(key, 0);
            Integer inTransitCount = inTransitRefundedQty.getOrDefault(key, 0);
            int unshippedQty = unshippedCount == null ? -1 : unshippedCount;
            int inTransitQty = inTransitCount == null ? -1 : inTransitCount;
            long unresolved = pending.values().stream().map(lines -> lines.get(key)).filter(Objects::nonNull)
                    .mapToLong(PendingLine::quantity).sum();
            require(unshippedQty >= 0 && inTransitQty >= 0
                    && unshippedQty + (long) inTransitQty + unresolved <= paidQty.getOrDefault(key, 0),
                    TradeErrorCode.REFUND_BUDGET_INVARIANT);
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
    public int pendingQuantity(String line) {
        return pendingAttribution.values().stream().map(lines -> lines.get(line)).filter(Objects::nonNull)
                .mapToInt(PendingLine::quantity).sum();
    }
    public int frozenAt(String line, String source) {
        int possible = 0;
        int capacity = 0;
        for (var lines : pendingAttribution.values()) {
            var pending = lines.get(line);
            if (pending != null) {
                possible = Math.addExact(possible, pending.possible(source));
                capacity = Math.max(capacity, pending.sources().getOrDefault(source, 0));
            }
        }
        return Math.min(possible, capacity);
    }
    public int confirmedReceived(String line) {
        return paidQty.getOrDefault(line, 0) - unshippedRefundedQty.getOrDefault(line, 0)
                - inTransitRefundedQty.getOrDefault(line, 0) - pendingQuantity(line);
    }
    public RefundBudget withPending(String caseId, Map<String, PendingLine> lines) {
        if (lines.isEmpty())
            return this;
        var pending = new TreeMap<>(pendingAttribution);
        require(pending.putIfAbsent(caseId, Map.copyOf(lines)) == null, TradeErrorCode.REFUND_ALREADY_ATTRIBUTED);
        return new RefundBudget(heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
                unshippedRefundedQty, inTransitRefundedQty, pending);
    }
    public RefundBudget attribute(String caseId, String line, String source, int count, boolean pickup, int capacity) {
        require(count > 0 && count <= capacity, TradeErrorCode.HISTORICAL_REFUND_QUANTITY_EXCEEDED);
        var lines = new TreeMap<>(pendingAttribution.getOrDefault(caseId, Map.of()));
        var previous = lines.get(line);
        require(previous != null, TradeErrorCode.HISTORICAL_REFUND_QUANTITY_EXCEEDED);
        var remaining = previous.allocate(source, count);
        if (remaining == null)
            lines.remove(line);
        else
            lines.put(line, remaining);
        var pending = new TreeMap<>(pendingAttribution);
        if (lines.isEmpty())
            pending.remove(caseId);
        else
            pending.put(caseId, lines);

        var beforeShipping = new TreeMap<>(unshippedRefundedQty);
        var afterShipping = new TreeMap<>(inTransitRefundedQty);
        if (pickup || UNSHIPPED.equals(source))
            beforeShipping.merge(line, count, Math::addExact);
        else if (!RECEIVED.equals(source))
            afterShipping.merge(line, count, Math::addExact);
        return new RefundBudget(heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
                beforeShipping, afterShipping, pending)
                .limitSources(line, Map.of(source, capacity - count), Integer.MAX_VALUE);
    }
    /** A confirmed delivery/refund changes physical stock. No later allocation can use those units. */
    public RefundBudget limitSources(String line, Map<String, Integer> physical) {
        return limitSources(line, physical, 0);
    }
    private RefundBudget limitSources(String line, Map<String, Integer> physical, int otherSourceLimit) {
        var pending = new TreeMap<>(pendingAttribution);
        boolean changed = false;
        for (var entry : pending.entrySet()) {
            var previous = entry.getValue().get(line);
            if (previous == null)
                continue;
            var sources = new TreeMap<>(previous.sources());
            sources.replaceAll((id, cap) -> Math.min(cap, physical.getOrDefault(id, otherSourceLimit)));
            sources.values().removeIf(cap -> cap == 0);
            if (!sources.equals(previous.sources())) {
                var lines = new TreeMap<>(entry.getValue());
                require(sources.values().stream().mapToLong(Integer::longValue).sum() >= previous.quantity(),
                        TradeErrorCode.HISTORICAL_REFUND_QUANTITY_EXCEEDED);
                lines.put(line, new PendingLine(previous.quantity(), sources));
                entry.setValue(lines);
                changed = true;
            }
        }
        return changed
                ? new RefundBudget(heldQty, paidQty, heldCents, paidCents, freightHeld, freightPaid,
                        unshippedRefundedQty, inTransitRefundedQty, pending)
                : this;
    }
    public long held() {
        return heldCents.values().stream().mapToLong(Long::longValue).sum() + freightHeld;
    }
    public long refunded() {
        return paidCents.values().stream().mapToLong(Long::longValue).sum() + freightPaid;
    }
    public Reserved reserve(List<OrderLine> lines, Map<String, Integer> requested, boolean freight, long freightTotal) {
        require(requested != null && !requested.isEmpty(), TradeErrorCode.EMPTY_REFUND);
        var heldQuantity = new TreeMap<>(this.heldQty);
        var heldCents = new TreeMap<>(this.heldCents);
        var amounts = new TreeMap<String, Long>();
        for (var entry : requested.entrySet()) {
            OrderLine line = lines.stream().filter(orderLine -> orderLine.lineId().equals(entry.getKey())).findFirst()
                    .orElseThrow(() -> new BusinessException(TradeErrorCode.INVALID_ORDER_LINE));
            int qty = Checks.qty(entry.getValue());
            int currentHeldQty = this.heldQty.getOrDefault(line.lineId(), 0);
            if (line.goodsCents() % line.quantity() != 0) {
                require(currentHeldQty == 0, TradeErrorCode.NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS);
            }
            int remaining = line.quantity() - currentHeldQty - this.paidQty.getOrDefault(line.lineId(), 0);
            require(qty <= remaining, SharedDomainErrorCode.REFUND_QUANTITY_EXCEEDED);
            long moneyRemaining = line.goodsCents() - this.heldCents.getOrDefault(line.lineId(), 0L)
                    - this.paidCents.getOrDefault(line.lineId(), 0L);
            // 非整除议价行已限制同时仅一笔在途售后；当无在途售后且本次清零全部剩余可退数量时结清分币尾差，确保多笔顺序退满 100% 金额。
            long proportional = Math.multiplyExact(line.goodsCents(), qty) / line.quantity();
            long amount = (currentHeldQty == 0 && qty == remaining)
                    ? moneyRemaining
                    : Math.min(moneyRemaining, proportional);
            require(amount > 0 && amount <= moneyRemaining, SharedDomainErrorCode.REFUND_AMOUNT_EXCEEDED);
            heldQuantity.merge(line.lineId(), qty, Math::addExact);
            heldCents.merge(line.lineId(), amount, Math::addExact);
            amounts.put(line.lineId(), amount);
        }
        long freightAmount = freight ? freightTotal - freightHeld - freightPaid : 0;
        require(!freight || freightAmount > 0, TradeErrorCode.FREIGHT_ALREADY_REFUNDED);
        Allocation allocation = new Allocation(requested, amounts, freightAmount);
        return new Reserved(new RefundBudget(heldQuantity, this.paidQty, heldCents, this.paidCents,
                freightHeld + freightAmount, freightPaid,
                unshippedRefundedQty, inTransitRefundedQty, pendingAttribution), allocation);
    }
    /** 定额协商折价赔偿 / 清仓部分子资产退回预占：不占用销售数量池、不退整单运费，仅冻结订单行金额预算。 */
    public Reserved reserveCompensation(List<OrderLine> lines, Map<String, Long> requestedAmountsByLine) {
        require(requestedAmountsByLine != null && !requestedAmountsByLine.isEmpty(), TradeErrorCode.EMPTY_REFUND);
        var nextHeldCents = new TreeMap<>(this.heldCents);
        var quantities = new TreeMap<String, Integer>();
        var amounts = new TreeMap<String, Long>();
        for (var entry : requestedAmountsByLine.entrySet()) {
            String lineId = entry.getKey();
            require(lineId != null && !lineId.isBlank(), TradeErrorCode.INVALID_ORDER_LINE);
            OrderLine line = lines.stream().filter(orderLine -> orderLine.lineId().equals(lineId)).findFirst()
                    .orElseThrow(() -> new BusinessException(TradeErrorCode.INVALID_ORDER_LINE));
            Long rawAmount = entry.getValue();
            require(rawAmount != null, CommonErrorCode.INVALID_AMOUNT);
            long amount = Checks.amount(rawAmount);
            require(amount > 0, CommonErrorCode.INVALID_AMOUNT);
            int remainingQty = line.quantity() - this.heldQty.getOrDefault(line.lineId(), 0)
                    - this.paidQty.getOrDefault(line.lineId(), 0);
            require(remainingQty > 0, SharedDomainErrorCode.REFUND_QUANTITY_EXCEEDED);
            long moneyRemaining = line.goodsCents() - this.heldCents.getOrDefault(line.lineId(), 0L)
                    - this.paidCents.getOrDefault(line.lineId(), 0L);
            require(amount <= moneyRemaining, SharedDomainErrorCode.REFUND_AMOUNT_EXCEEDED);
            quantities.put(line.lineId(), 0);
            amounts.put(line.lineId(), amount);
            nextHeldCents.merge(line.lineId(), amount, Math::addExact);
        }
        Allocation allocation = new Allocation(quantities, amounts, 0L);
        return new Reserved(new RefundBudget(this.heldQty, this.paidQty, nextHeldCents, this.paidCents,
                freightHeld, freightPaid, unshippedRefundedQty, inTransitRefundedQty, pendingAttribution), allocation);
    }
    /** 协商还价被买家确认或平台仲裁核定更低定额时，原子释放差额 heldCents 并生成更新后的 Allocation。 */
    public Reserved reduceHeldAllocation(Allocation previous, Map<String, Long> reducedCentsByLine) {
        Checks.notNull(previous, "ALLOCATION");
        require(reducedCentsByLine != null && !reducedCentsByLine.isEmpty(), TradeErrorCode.EMPTY_REFUND);
        require(reducedCentsByLine.keySet().equals(previous.cents().keySet()), TradeErrorCode.REFUND_HOLD_MISMATCH);
        var nextHeldCents = new TreeMap<>(this.heldCents);
        var nextAmounts = new TreeMap<String, Long>();
        for (var entry : previous.cents().entrySet()) {
            String lineId = entry.getKey();
            long previousAmount = entry.getValue();
            Long rawNext = reducedCentsByLine.get(lineId);
            require(rawNext != null, CommonErrorCode.INVALID_AMOUNT);
            long nextAmount = Checks.amount(rawNext);
            require(nextAmount > 0 && nextAmount <= previousAmount, SharedDomainErrorCode.REFUND_AMOUNT_EXCEEDED);
            long releaseDelta = previousAmount - nextAmount;
            if (releaseDelta > 0) {
                long currentHeld = nextHeldCents.getOrDefault(lineId, 0L);
                require(currentHeld >= releaseDelta, TradeErrorCode.REFUND_HOLD_MISMATCH);
                nextHeldCents.put(lineId, currentHeld - releaseDelta);
            }
            nextAmounts.put(lineId, nextAmount);
        }
        Allocation updatedAllocation = new Allocation(previous.quantities(), nextAmounts, previous.freightCents());
        return new Reserved(new RefundBudget(this.heldQty, this.paidQty, nextHeldCents, this.paidCents,
                freightHeld, freightPaid, unshippedRefundedQty, inTransitRefundedQty, pendingAttribution),
                updatedAllocation);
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
    private RefundBudget move(Allocation value, boolean paid, Map<String, Integer> unshippedDeltaByLine,
            Map<String, Integer> inTransitDeltaByLine) {
        var heldQuantity = new TreeMap<>(this.heldQty);
        var paidQuantity = new TreeMap<>(this.paidQty);
        var heldCents = new TreeMap<>(this.heldCents);
        var paidCents = new TreeMap<>(this.paidCents);
        var unshippedQty = new TreeMap<>(this.unshippedRefundedQty);
        var inTransitQty = new TreeMap<>(this.inTransitRefundedQty);
        value.quantities.forEach((id, qty) -> {
            require(qty != null && qty >= 0, TradeErrorCode.REFUND_HOLD_MISMATCH);
            if (qty == 0) {
                return;
            }
            int currentHeld = heldQuantity.getOrDefault(id, 0);
            require(currentHeld >= qty, TradeErrorCode.REFUND_HOLD_MISMATCH);
            heldQuantity.put(id, currentHeld - qty);
            if (paid)
                paidQuantity.merge(id, qty, Math::addExact);
        });
        value.cents.forEach((id, amount) -> {
            require(amount != null && amount >= 0L, TradeErrorCode.REFUND_HOLD_MISMATCH);
            if (amount == 0L) {
                return;
            }
            long currentHeld = heldCents.getOrDefault(id, 0L);
            require(currentHeld >= amount, TradeErrorCode.REFUND_HOLD_MISMATCH);
            heldCents.put(id, currentHeld - amount);
            if (paid)
                paidCents.merge(id, amount, Math::addExact);
        });
        if (paid) {
            var keys = new HashSet<String>();
            if (unshippedDeltaByLine != null)
                keys.addAll(unshippedDeltaByLine.keySet());
            if (inTransitDeltaByLine != null)
                keys.addAll(inTransitDeltaByLine.keySet());
            for (String id : keys) {
                Integer unshippedCount = unshippedDeltaByLine == null ? 0 : unshippedDeltaByLine.getOrDefault(id, 0);
                Integer inTransitCount = inTransitDeltaByLine == null ? 0 : inTransitDeltaByLine.getOrDefault(id, 0);
                int unshippedDelta = unshippedCount == null ? -1 : unshippedCount;
                int inTransitDelta = inTransitCount == null ? -1 : inTransitCount;
                require(unshippedDelta >= 0 && inTransitDelta >= 0
                        && Math.addExact(unshippedDelta, inTransitDelta) <= value.quantities.getOrDefault(id, 0),
                        TradeErrorCode.REFUND_HOLD_MISMATCH);
                if (unshippedDelta > 0)
                    unshippedQty.merge(id, unshippedDelta, Math::addExact);
                if (inTransitDelta > 0)
                    inTransitQty.merge(id, inTransitDelta, Math::addExact);
            }
        }
        require(freightHeld >= value.freightCents, TradeErrorCode.REFUND_HOLD_MISMATCH);
        return new RefundBudget(heldQuantity, paidQuantity, heldCents, paidCents, freightHeld - value.freightCents,
                freightPaid + (paid ? value.freightCents : 0), unshippedQty, inTransitQty, pendingAttribution);
    }
}
