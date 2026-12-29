package com.yifulu.market.cases.trade;

import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

/** 订单关联物流/自提包裹查询与在途退款余量核算。 */
public final class OrderShipments {
    private OrderShipments() {
    }

    public static int outstanding(Shipment shipment, String line) {
        return shipment.quantities().getOrDefault(line, 0) - shipment.received().getOrDefault(line, 0)
                - shipment.inTransitRefunded().getOrDefault(line, 0);
    }

    public static Map<String, Integer> remainingInTransitByShipment(TradeOrder order, List<Shipment> shipments,
            String line) {
        int orderInTransitRefunded = order.refundBudget().inTransitRefundedQty().getOrDefault(line, 0);
        int shipmentInTransitRefunded = 0;
        var remaining = new TreeMap<String, Integer>();
        for (var shipment : shipments) {
            shipmentInTransitRefunded = Math.addExact(
                    shipmentInTransitRefunded, shipment.inTransitRefunded().getOrDefault(line, 0));
            int available = outstanding(shipment, line);
            if (available > 0) {
                remaining.put(shipment.id(), available);
            }
        }
        require(orderInTransitRefunded == shipmentInTransitRefunded,
                AfterSalesErrorCode.INCONSISTENT_SHIPMENT_REFUND);
        return Map.copyOf(remaining);
    }

    public static List<Shipment> list(ReadRepository tx, TradeOrder order) {
        var found = tx.findShipmentsByOrderIds(order.ownerId(), List.of(order.id()));
        if (found == null || found.isEmpty()) {
            return List.of();
        }
        return found.stream()
                .filter(shipment -> shipment.orderId().equals(order.id())
                        && shipment.merchantId().equals(order.merchantId())
                        && shipment.stateEnum() != ShipmentState.CANCELLED)
                .sorted(Comparator.comparing(Shipment::id))
                .toList();
    }
}
