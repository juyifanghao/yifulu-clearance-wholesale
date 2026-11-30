package com.yifulu.market.domain.aftersales.service;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase.RefundTarget;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.Checks;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

public final class RefundTargetPolicy {
    private RefundTargetPolicy() {
    }

    public static RefundTarget reserve(TradeOrder order, List<AfterSalesCase> active,
            Map<String, TransitRefundBalance> balances,
            Map<String, Integer> quantities, String type, String pool, String shipmentId) {
        boolean returned = type.equals("RETURN_REFUND");
        require(pool == null || Set.of("PRE_RECEIPT", "POST_RECEIPT").contains(pool), "INVALID_REFUND_POOL");
        require(!returned || shipmentId == null && !"PRE_RECEIPT".equals(pool), "INVALID_REFUND_POOL");
        require(shipmentId == null || !"POST_RECEIPT".equals(pool), "INVALID_REFUND_SHIPMENT");
        var unshipped = new TreeMap<String, Integer>();
        var postReceipt = new TreeMap<String, Integer>();
        var inTransit = new TreeMap<String, Integer>();
        var shipmentByLine = new TreeMap<String, String>();
        var budget = order.refundBudget();
        for (var item : quantities.entrySet()) {
            String lineId = item.getKey();
            int requested = Checks.qty(item.getValue());
            order.line(lineId);
            int received = order.received().getOrDefault(lineId, 0);
            int availablePost = received - budget.confirmedReceived(lineId)
                    - budget.frozenAt(lineId, RefundBudget.RECEIVED);
            int availableUnshipped = order.shippableQuantity(lineId);
            var historical = balances.get(lineId);
            var remainingByShipment = new TreeMap<>(historical.remainingByShipment());
            remainingByShipment.replaceAll((id, capacity) -> Math.max(0, capacity - budget.frozenAt(lineId, id)));
            if (historical.unassigned() > 0 && historical.soleShipmentId() != null)
                remainingByShipment.computeIfPresent(historical.soleShipmentId(),
                        (id, available) -> Math.max(0, available - historical.unassigned()));
            if (order.delivery().method() == DeliveryMethod.PICKUP) {
                availableUnshipped += remainingByShipment.values().stream().mapToInt(Integer::intValue).sum();
                remainingByShipment.clear();
            }
            for (var other : active) {
                int held = other.allocation().quantities().getOrDefault(lineId, 0);
                if (held == 0)
                    continue;
                var target = other.refundTarget();
                if (target == null) {
                    require(other.type().equals("RETURN_REFUND"), "HISTORICAL_REFUND_TARGET_UNRESOLVED");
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
            boolean hasPre = availableUnshipped > 0 || !remainingByShipment.isEmpty();
            require(returned || pool != null || shipmentId != null || !hasPre || availablePost <= 0,
                    "AFTERSALES_POOL_REQUIRED");
            if (returned || "POST_RECEIPT".equals(pool)
                    || pool == null && shipmentId == null && !hasPre && availablePost > 0) {
                require(requested <= availablePost,
                        returned ? "RETURN_QUANTITY_EXCEEDS_RECEIPT" : "REFUND_QUANTITY_EXCEEDED");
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
            require(shipmentId != null || remainingByShipment.size() <= 1, "REFUND_SHIPMENT_REQUIRED");
            String selected = shipmentId == null && !remainingByShipment.isEmpty()
                    ? remainingByShipment.firstKey()
                    : shipmentId;
            require(selected != null && remainingByShipment.containsKey(selected),
                    shipmentId == null ? "REFUND_QUANTITY_EXCEEDED" : "INVALID_REFUND_SHIPMENT");
            require(fromTransit <= remainingByShipment.get(selected), "REFUND_QUANTITY_EXCEEDED");
            inTransit.put(lineId, fromTransit);
            shipmentByLine.put(lineId, selected);
        }
        return new RefundTarget(unshipped, postReceipt, inTransit, shipmentByLine);
    }
}
