package com.yifulu.market.domain.aftersales.model.valobj;

import java.util.Map;
import static com.yifulu.market.types.BusinessException.require;

/** Per-order-line parcel capacity before allocating refunds from legacy order-only snapshots. */
public record TransitRefundBalance(int unassigned, Map<String, Integer> remainingByShipment) {
    public TransitRefundBalance {
        require(unassigned >= 0
                && unassigned <= remainingByShipment.values().stream().mapToLong(Integer::longValue).sum(),
                "INCONSISTENT_SHIPMENT_REFUND");
        remainingByShipment = Map.copyOf(remainingByShipment);
    }
    public String soleShipmentId() {
        return remainingByShipment.size() == 1 ? remainingByShipment.keySet().iterator().next() : null;
    }
    public void requireIdentifiable() {
        require(unassigned == 0 || soleShipmentId() != null, "HISTORICAL_SHIPMENT_REVIEW_REQUIRED");
    }
}
