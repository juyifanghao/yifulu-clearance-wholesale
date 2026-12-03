package com.yifulu.market.domain.aftersales.model.valobj;

import java.util.Map;

/** 订单各售后来源池的权威剩余可退容量快照（由 RefundTargetPolicy 统一推导）。 */
public record RefundPoolAvailability(String orderId, Map<String, LinePool> lines) {
    public RefundPoolAvailability {
        lines = Map.copyOf(lines);
    }

    public record LinePool(
            int wholeRemaining,
            int received,
            int postReceiptAvailable,
            int postReceiptOccupied,
            int unshippedAvailable,
            Map<String, Integer> inTransitByShipment,
            int preReceiptAutoAvailable,
            boolean requiresPoolSelection,
            boolean requiresShipmentSelection,
            boolean preReceiptHistoricalBlocked,
            String blockedCode) {
        public LinePool {
            inTransitByShipment = Map.copyOf(inTransitByShipment);
        }
    }
}
