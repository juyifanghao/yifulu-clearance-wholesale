package com.yifulu.market.domain.trade.service;

import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Map;
import java.util.TreeMap;

/** Applies previously reserved refund quantities to fulfillment balances. Money remains in RefundBudget. */
public record RefundFulfillmentAllocation(Map<String, Integer> unshippedByLine, Map<String, Integer> inTransitByLine,
        Map<String, Integer> cancelledPickupByLine, Map<String, Map<String, Integer>> cancelledByShipment) {
    public RefundFulfillmentAllocation {
        unshippedByLine = Map.copyOf(unshippedByLine);
        inTransitByLine = Map.copyOf(inTransitByLine);
        cancelledPickupByLine = Map.copyOf(cancelledPickupByLine);
        var orderedShipments = new TreeMap<String, Map<String, Integer>>();
        cancelledByShipment
                .forEach((shipmentId, quantities) -> orderedShipments.put(shipmentId, Map.copyOf(quantities)));
        cancelledByShipment = Collections.unmodifiableSortedMap(orderedShipments);
    }

    public static RefundFulfillmentAllocation empty() {
        return new RefundFulfillmentAllocation(Map.of(), Map.of(), Map.of(), Map.of());
    }

    /** Stock IDs determine the caller's inventory lock order. */
    public static Map<String, Integer> returnAllowanceByStock(TradeOrder order,
            Map<String, Integer> confirmedQuantities) {
        var allowances = new TreeMap<String, Integer>();
        confirmedQuantities.forEach((lineId, quantity) -> {
            var line = order.line(lineId);
            if (quantity > 0)
                allowances.merge(line.stockId(), quantity, Math::addExact);
        });
        return Collections.unmodifiableSortedMap(allowances);
    }

    /** A bound pickup refund actually cancels stock now. Prefer free units, then only choices
     * that leave a complete assignment for every historic case and other live reservation. */
    public static RefundFulfillmentAllocation forReservedPreReceipt(TradeOrder order, Map<String, Integer> preReceipt,
            Map<String, Map<String, Integer>> ready, Map<String, RefundSourceCapacity> capacities) {
        var cancelled = new TreeMap<String, Map<String, Integer>>();
        var byLine = new TreeMap<String, Integer>();
        for (var item : preReceipt.entrySet()) {
            String line = item.getKey();
            var eligible = new ArrayList<String>();
            eligible.add(RefundBudget.UNSHIPPED);
            ready.forEach((id, lines) -> {
                if (lines.containsKey(line))
                    eligible.add(id);
            });
            var frozen = new TreeMap<String, Integer>();
            eligible.forEach(id -> frozen.put(id, order.refundBudget().frozenAt(line, id)));
            var used = capacities.get(line).consumePreReceipt(item.getValue(), eligible, frozen);
            used.forEach((id, count) -> {
                if (!RefundBudget.UNSHIPPED.equals(id)) {
                    cancelled.computeIfAbsent(id, key -> new TreeMap<>()).put(line, count);
                    byLine.merge(line, count, Math::addExact);
                }
            });
        }
        return new RefundFulfillmentAllocation(preReceipt, Map.of(), byLine, cancelled);
    }

    public static RefundFulfillmentAllocation forRefundOnly(TradeOrder order, Map<String, Integer> confirmedQuantities,
            Map<String, Map<String, Integer>> readyPickupQuantities) {
        var unshippedByLine = new TreeMap<String, Integer>();
        var inTransitByLine = new TreeMap<String, Integer>();
        var cancelledByLine = new TreeMap<String, Integer>();
        var cancelledByShipment = new TreeMap<String, Map<String, Integer>>();
        var orderedPickups = readyPickupQuantities instanceof java.util.SortedMap<?, ?>
                ? readyPickupQuantities
                : new TreeMap<>(readyPickupQuantities);
        for (var allocation : confirmedQuantities.entrySet()) {
            String lineId = allocation.getKey();
            int shipped = order.shipped().getOrDefault(lineId, 0);
            int genuinelyUnshipped = order.shippableQuantity(lineId);
            int fromUnshipped = Math.min(allocation.getValue(), genuinelyUnshipped);
            int remaining = allocation.getValue() - fromUnshipped;
            int fromPickup = 0;
            for (var shipment : orderedPickups.entrySet()) {
                if (remaining <= 0)
                    break;
                int available = shipment.getValue().getOrDefault(lineId, 0)
                        - order.refundBudget().frozenAt(lineId, shipment.getKey());
                int cancelled = Math.min(remaining, Math.max(0, available));
                if (cancelled > 0) {
                    cancelledByShipment.computeIfAbsent(shipment.getKey(), id -> new TreeMap<>()).put(lineId,
                            cancelled);
                    fromPickup += cancelled;
                    remaining -= cancelled;
                }
            }
            if (fromPickup > 0)
                cancelledByLine.put(lineId, fromPickup);
            if (fromUnshipped + fromPickup > 0)
                unshippedByLine.put(lineId, fromUnshipped + fromPickup);
            int received = order.received().getOrDefault(lineId, 0);
            int previouslyRefundedInTransit = order.refundBudget().inTransitRefundedQty().getOrDefault(lineId, 0);
            int inTransitAvailable = Math.max(0, shipped - fromPickup - received - previouslyRefundedInTransit);
            int fromTransit = Math.min(remaining, inTransitAvailable);
            if (fromTransit > 0)
                inTransitByLine.put(lineId, fromTransit);
        }
        return new RefundFulfillmentAllocation(unshippedByLine, inTransitByLine, cancelledByLine, cancelledByShipment);
    }
}
