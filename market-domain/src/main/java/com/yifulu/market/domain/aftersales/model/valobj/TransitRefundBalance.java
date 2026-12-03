package com.yifulu.market.domain.aftersales.model.valobj;

import java.util.Map;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

/** Per-order-line parcel capacity before allocating refunds from legacy order-only snapshots. */
public record TransitRefundBalance(int unassigned, Map<String, Integer> remainingByShipment,
        Map<String, Map<String, Integer>> proven, Map<String, Map<String, Integer>> possible, boolean unknown) {
    public TransitRefundBalance {
        require(unassigned >= 0
                && unassigned <= remainingByShipment.values().stream().mapToLong(Integer::longValue).sum(),
                AfterSalesErrorCode.INCONSISTENT_SHIPMENT_REFUND);
        remainingByShipment = Map.copyOf(remainingByShipment);
        proven = Map.copyOf(proven);
        possible = Map.copyOf(possible);
    }
    public static TransitRefundBalance unresolved(int missing, Map<String, Integer> remaining) {
        return new TransitRefundBalance(missing, remaining, Map.of(), Map.of(), missing > 0);
    }
    public Map<String, Integer> possibleCapacity() {
        if (unknown)
            return remainingByShipment;
        var sources = new TreeMap<String, Integer>();
        for (var row : possible.values())
            row.forEach((id, max) -> sources.merge(id, max, (a, b) -> (int) Math.min(remainingByShipment.get(id),
                    (long) a + b)));
        return sources;
    }
    public String soleShipmentId() {
        if (unknown || possible.size() != 1 || !possible.equals(proven))
            return null;
        var options = possible.values().iterator().next();
        return options.size() == 1 && options.containsValue(unassigned) ? options.keySet().iterator().next() : null;
    }
    public void requireIdentifiable(String shipmentId) {
        require(unassigned == 0 || shipmentId != null && !possibleCapacity().containsKey(shipmentId)
                || soleShipmentId() != null, AfterSalesErrorCode.HISTORICAL_SHIPMENT_REVIEW_REQUIRED);
    }
}
