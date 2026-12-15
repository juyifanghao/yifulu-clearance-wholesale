package com.yifulu.market.domain.aftersales.service;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.RefundTarget;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.aftersales.model.valobj.RefundPoolAvailability;
import com.yifulu.market.domain.aftersales.model.valobj.RefundSourcePool;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.ErrorCode;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

/** 订单各售后来源池（未发货、在途包裹、已签收）容量核算与预占策略。 */
public final class RefundTargetPolicy {
    private RefundTargetPolicy() {
    }

    private record ComputedLine(
            int wholeRemaining,
            int received,
            int availablePost,
            int availableUnshipped,
            TreeMap<String, Integer> remainingByShipment,
            boolean nonDivisibleInProgress,
            boolean moneyExhausted) {}

    private static ComputedLine computeLine(
            TradeOrder order,
            List<AfterSalesCase> active,
            Map<String, Integer> inTransitRemaining,
            String lineId) {
        var line = order.line(lineId);
        var budget = order.refundBudget();
        int heldQty = budget.heldQty().getOrDefault(lineId, 0);
        int paidQty = budget.paidQty().getOrDefault(lineId, 0);
        int wholeRemaining = Math.max(0, line.quantity() - heldQty - paidQty);
        long lineHeldCents = budget.heldCents().getOrDefault(lineId, 0L);
        long linePaidCents = budget.paidCents().getOrDefault(lineId, 0L);
        long lineRemainingCents = Math.max(0L, line.goodsCents() - lineHeldCents - linePaidCents);
        boolean moneyExhausted = lineRemainingCents <= 0L;
        boolean nonDivisibleInProgress = line.goodsCents() % line.quantity() != 0 && heldQty > 0;
        int received = order.received().getOrDefault(lineId, 0);
        int availablePost = received - budget.confirmedReceived(lineId)
                - budget.frozenAt(lineId, RefundBudget.RECEIVED);
        int availableUnshipped = order.shippableQuantity(lineId);
        var remainingByShipment = new TreeMap<String, Integer>();
        if (inTransitRemaining != null) {
            inTransitRemaining.forEach((id, capacity) -> remainingByShipment.put(
                    id, Math.max(0, capacity - budget.frozenAt(lineId, id))));
        }
        if (order.delivery().method() == DeliveryMethod.PICKUP) {
            availableUnshipped += remainingByShipment.values().stream().mapToInt(Integer::intValue).sum();
            remainingByShipment.clear();
        }
        for (var other : active) {
            int held = other.allocation().quantities().getOrDefault(lineId, 0);
            if (held == 0) {
                continue;
            }
            var target = other.refundTarget();
            if (target == null) {
                availablePost -= held;
                continue;
            }
            availablePost -= target.postReceipt().getOrDefault(lineId, 0);
            availableUnshipped -= target.unshipped().getOrDefault(lineId, 0);
            String bound = target.shipmentByLine().get(lineId);
            if (bound != null) {
                remainingByShipment.merge(bound, -target.inTransit().get(lineId), Integer::sum);
            }
        }
        remainingByShipment.values().removeIf(value -> value <= 0);
        return new ComputedLine(wholeRemaining, received, availablePost, availableUnshipped,
                remainingByShipment, nonDivisibleInProgress, moneyExhausted);
    }

    public static RefundPoolAvailability availability(
            TradeOrder order,
            List<AfterSalesCase> active,
            Map<String, Map<String, Integer>> inTransitByLine) {
        var lines = new LinkedHashMap<String, RefundPoolAvailability.LinePool>();
        for (var line : order.lines()) {
            String lineId = line.lineId();
            var computed = computeLine(order, active, inTransitByLine.getOrDefault(lineId, Map.of()), lineId);
            boolean moneyExhausted = computed.moneyExhausted();
            int wholeRemaining = moneyExhausted ? 0 : computed.wholeRemaining();
            String blockedCode = computed.nonDivisibleInProgress()
                    ? "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS"
                    : "";
            boolean hardBlocked = !blockedCode.isEmpty();
            boolean clamped = hardBlocked || moneyExhausted;
            int rawPostAvailable = clamped ? 0 : Math.min(wholeRemaining, Math.max(0, computed.availablePost()));
            int postAvailable = clamped ? 0 : rawPostAvailable;
            int postOccupied = Math.max(0, computed.received() - rawPostAvailable);
            var inTransit = new TreeMap<String, Integer>();
            if (!clamped) {
                computed.remainingByShipment().forEach((shipmentId, remaining) -> {
                    int capped = Math.min(wholeRemaining, remaining);
                    if (capped > 0) {
                        inTransit.put(shipmentId, capped);
                    }
                });
            }
            int unshippedAvailable = clamped
                    ? 0
                    : Math.min(wholeRemaining, Math.max(0, computed.availableUnshipped()));
            boolean requiresShipmentSelection = !clamped && computed.remainingByShipment().size() > 1;
            int preReceiptAutoAvailable;
            if (clamped) {
                preReceiptAutoAvailable = 0;
            } else if (computed.remainingByShipment().size() == 1) {
                int sole = computed.remainingByShipment().values().iterator().next();
                preReceiptAutoAvailable = Math.min(wholeRemaining, unshippedAvailable + sole);
            } else {
                preReceiptAutoAvailable = unshippedAvailable;
            }
            boolean hasPre = computed.availableUnshipped() > 0 || !computed.remainingByShipment().isEmpty();
            boolean requiresPoolSelection = !clamped && hasPre && postAvailable > 0;
            lines.put(lineId, new RefundPoolAvailability.LinePool(
                    wholeRemaining,
                    computed.received(),
                    postAvailable,
                    postOccupied,
                    unshippedAvailable,
                    inTransit,
                    preReceiptAutoAvailable,
                    requiresPoolSelection,
                    requiresShipmentSelection,
                    blockedCode));
        }
        return new RefundPoolAvailability(order.id(), lines);
    }

    public static RefundTarget reserve(
            TradeOrder order,
            List<AfterSalesCase> active,
            Map<String, Map<String, Integer>> inTransitByLine,
            Map<String, Integer> quantities,
            String type,
            String pool,
            String shipmentId) {
        boolean returned = AfterSalesType.RETURN_REFUND.name().equals(type);
        RefundSourcePool selectedPool = RefundSourcePool.parseNullable(pool);
        require(!returned || shipmentId == null && selectedPool != RefundSourcePool.PRE_RECEIPT,
                AfterSalesErrorCode.INVALID_REFUND_POOL);
        require(shipmentId == null || selectedPool != RefundSourcePool.POST_RECEIPT,
                SharedDomainErrorCode.INVALID_REFUND_SHIPMENT);
        var unshipped = new TreeMap<String, Integer>();
        var postReceipt = new TreeMap<String, Integer>();
        var inTransit = new TreeMap<String, Integer>();
        var shipmentByLine = new TreeMap<String, String>();
        require(quantities != null && !quantities.isEmpty(), TradeErrorCode.EMPTY_REFUND);
        for (var item : quantities.entrySet()) {
            String lineId = item.getKey();
            require(lineId != null, TradeErrorCode.INVALID_ORDER_LINE);
            int requested = Checks.qty(item.getValue());
            var computed = computeLine(order, active, inTransitByLine.getOrDefault(lineId, Map.of()), lineId);
            int availablePost = computed.availablePost();
            int availableUnshipped = computed.availableUnshipped();
            var remainingByShipment = computed.remainingByShipment();
            boolean hasPre = availableUnshipped > 0 || !remainingByShipment.isEmpty();
            require(returned || selectedPool != null || shipmentId != null || !hasPre || availablePost <= 0,
                    AfterSalesErrorCode.AFTERSALES_POOL_REQUIRED);
            if (returned || selectedPool == RefundSourcePool.POST_RECEIPT
                    || selectedPool == null && shipmentId == null && !hasPre && availablePost > 0) {
                require(requested <= availablePost,
                        returned
                                ? (ErrorCode) AfterSalesErrorCode.RETURN_QUANTITY_EXCEEDS_RECEIPT
                                : SharedDomainErrorCode.REFUND_QUANTITY_EXCEEDED);
                postReceipt.put(lineId, requested);
                continue;
            }
            int fromUnshipped = shipmentId == null ? Math.min(requested, Math.max(0, availableUnshipped)) : 0;
            if (fromUnshipped > 0) {
                unshipped.put(lineId, fromUnshipped);
            }
            int fromTransit = requested - fromUnshipped;
            if (fromTransit == 0) {
                continue;
            }
            require(shipmentId != null || remainingByShipment.size() <= 1,
                    AfterSalesErrorCode.REFUND_SHIPMENT_REQUIRED);
            String selected = shipmentId == null && !remainingByShipment.isEmpty()
                    ? remainingByShipment.firstKey()
                    : shipmentId;
            require(selected != null && remainingByShipment.containsKey(selected),
                    shipmentId == null
                            ? SharedDomainErrorCode.REFUND_QUANTITY_EXCEEDED
                            : SharedDomainErrorCode.INVALID_REFUND_SHIPMENT);
            require(fromTransit <= remainingByShipment.get(selected), SharedDomainErrorCode.REFUND_QUANTITY_EXCEEDED);
            inTransit.put(lineId, fromTransit);
            shipmentByLine.put(lineId, selected);
        }
        return new RefundTarget(unshipped, postReceipt, inTransit, shipmentByLine);
    }
}
