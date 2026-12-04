package com.yifulu.market.domain.aftersales.service;

import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.aftersales.model.valobj.RefundSourcePool;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.RefundTarget;
import com.yifulu.market.domain.aftersales.model.valobj.RefundPoolAvailability;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.Checks;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

public final class RefundTargetPolicy {
    private RefundTargetPolicy() {
    }

    private record ComputedLine(
            int wholeRemaining,
            int received,
            int availablePost,
            int availableUnshipped,
            TreeMap<String, Integer> remainingByShipment,
            boolean legacyUnresolved,
            boolean nonDivisibleInProgress) {}

    private static ComputedLine computeLine(TradeOrder order, List<AfterSalesCase> active,
            TransitRefundBalance historical, String lineId) {
        var line = order.line(lineId);
        var budget = order.refundBudget();
        int heldQty = budget.heldQty().getOrDefault(lineId, 0);
        int paidQty = budget.paidQty().getOrDefault(lineId, 0);
        int wholeRemaining = Math.max(0, line.quantity() - heldQty - paidQty);
        boolean nonDivisibleInProgress = line.goodsCents() % line.quantity() != 0 && heldQty > 0;
        int received = order.received().getOrDefault(lineId, 0);
        int availablePost = received - budget.confirmedReceived(lineId)
                - budget.frozenAt(lineId, RefundBudget.RECEIVED);
        int availableUnshipped = order.shippableQuantity(lineId);
        var remainingByShipment = new TreeMap<>(historical.remainingByShipment());
        remainingByShipment.replaceAll((id, capacity) -> Math.max(0, capacity - budget.frozenAt(lineId, id)));
        if (historical.unassigned() > 0 && historical.soleShipmentId() != null)
            remainingByShipment.computeIfPresent(historical.soleShipmentId(),
                    (id, available) -> Math.max(0, available - historical.unassigned()));
        if (order.delivery().method() == DeliveryMethod.PICKUP) {
            availableUnshipped += remainingByShipment.values().stream().mapToInt(Integer::intValue).sum();
            remainingByShipment.clear();
        }
        boolean legacyUnresolved = false;
        for (var other : active) {
            int held = other.allocation().quantities().getOrDefault(lineId, 0);
            if (held == 0)
                continue;
            var target = other.refundTarget();
            if (target == null) {
                if (!other.typeEnum().isReturnRefund()) {
                    legacyUnresolved = true;
                    continue;
                }
                availablePost -= held;
            } else {
                availablePost -= target.postReceipt().getOrDefault(lineId, 0);
                availableUnshipped -= target.unshipped().getOrDefault(lineId, 0);
                String bound = target.shipmentByLine().get(lineId);
                if (bound != null)
                    remainingByShipment.merge(bound, -target.inTransit().get(lineId), Integer::sum);
            }
        }
        remainingByShipment.values().removeIf(value -> value <= 0);
        return new ComputedLine(wholeRemaining, received, availablePost, availableUnshipped,
                remainingByShipment, legacyUnresolved, nonDivisibleInProgress);
    }

    public static RefundPoolAvailability availability(TradeOrder order, List<AfterSalesCase> active,
            Map<String, TransitRefundBalance> balances) {
        var lines = new LinkedHashMap<String, RefundPoolAvailability.LinePool>();
        for (var line : order.lines()) {
            String lineId = line.lineId();
            var historical = balances.get(lineId);
            var computed = computeLine(order, active, historical, lineId);
            int wholeRemaining = computed.wholeRemaining();
            String blockedCode = computed.legacyUnresolved()
                    ? "HISTORICAL_REFUND_TARGET_UNRESOLVED"
                    : computed.nonDivisibleInProgress()
                            ? "NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS"
                            : "";
            boolean hardBlocked = !blockedCode.isEmpty();
            int rawPostAvailable = Math.min(wholeRemaining, Math.max(0, computed.availablePost()));
            int postAvailable = hardBlocked ? 0 : rawPostAvailable;
            int postOccupied = Math.max(0, computed.received() - rawPostAvailable);
            boolean preReceiptHistoricalBlocked = historical.unassigned() > 0 && historical.soleShipmentId() == null;
            var blockedShipments = preReceiptHistoricalBlocked
                    ? historical.possibleCapacity().keySet()
                    : Set.<String>of();
            var inTransit = new TreeMap<String, Integer>();
            if (!hardBlocked) {
                computed.remainingByShipment().forEach((shipmentId, remaining) -> {
                    if (!blockedShipments.contains(shipmentId)) {
                        int capped = Math.min(wholeRemaining, remaining);
                        if (capped > 0)
                            inTransit.put(shipmentId, capped);
                    }
                });
            }
            int unshippedAvailable = hardBlocked || preReceiptHistoricalBlocked
                    ? 0
                    : Math.min(wholeRemaining, Math.max(0, computed.availableUnshipped()));
            boolean requiresShipmentSelection = !hardBlocked && !preReceiptHistoricalBlocked
                    && computed.remainingByShipment().size() > 1;
            int preReceiptAutoAvailable;
            if (hardBlocked || preReceiptHistoricalBlocked) {
                preReceiptAutoAvailable = 0;
            } else if (computed.remainingByShipment().size() == 1) {
                int sole = computed.remainingByShipment().values().iterator().next();
                preReceiptAutoAvailable = Math.min(wholeRemaining, unshippedAvailable + sole);
            } else {
                preReceiptAutoAvailable = unshippedAvailable;
            }
            boolean hasPre = computed.availableUnshipped() > 0 || !computed.remainingByShipment().isEmpty();
            boolean requiresPoolSelection = !hardBlocked && hasPre && postAvailable > 0;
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
                    preReceiptHistoricalBlocked,
                    blockedCode));
        }
        return new RefundPoolAvailability(order.id(), lines);
    }

    public static RefundTarget reserve(TradeOrder order, List<AfterSalesCase> active,
            Map<String, TransitRefundBalance> balances,
            Map<String, Integer> quantities, String type, String pool, String shipmentId) {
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
            var historical = balances.get(lineId);
            var computed = computeLine(order, active, historical, lineId);
            require(!computed.legacyUnresolved(), AfterSalesErrorCode.HISTORICAL_REFUND_TARGET_UNRESOLVED);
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
            historical.requireIdentifiable(shipmentId);
            int fromUnshipped = shipmentId == null ? Math.min(requested, Math.max(0, availableUnshipped)) : 0;
            if (fromUnshipped > 0)
                unshipped.put(lineId, fromUnshipped);
            int fromTransit = requested - fromUnshipped;
            if (fromTransit == 0)
                continue;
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
