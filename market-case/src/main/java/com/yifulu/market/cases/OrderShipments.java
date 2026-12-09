package com.yifulu.market.cases;

import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;

/** 订单关联物流/自提包裹查询与现代在途退款余量核算。 */
final class OrderShipments {
    private OrderShipments() {
    }

    static int outstanding(Shipment shipment, String line) {
        return shipment.quantities().getOrDefault(line, 0) - shipment.received().getOrDefault(line, 0)
                - shipment.inTransitRefunded().getOrDefault(line, 0);
    }

    static TransitRefundBalance refundBalance(TradeOrder order, List<Shipment> shipments, String line) {
        int missing = order.refundBudget().inTransitRefundedQty().getOrDefault(line, 0);
        var remaining = new TreeMap<String, Integer>();
        for (var shipment : shipments) {
            missing -= shipment.inTransitRefunded().getOrDefault(line, 0);
            int available = outstanding(shipment, line);
            if (available > 0) {
                remaining.put(shipment.id(), available);
            }
        }
        return TransitRefundBalance.unresolved(missing, remaining);
    }

    static List<Shipment> list(ReadRepository tx, TradeOrder order) {
        var shipments = new ArrayList<Shipment>();
        String cursor = null;
        do {
            var page = tx.query(Shipment.class,
                    new Repository.Query(order.ownerId(), order.merchantId(), null, cursor, 100));
            page.stream()
                    .filter(shipment -> shipment.orderId().equals(order.id())
                            && shipment.stateEnum() != ShipmentState.CANCELLED)
                    .forEach(shipments::add);
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return shipments;
    }
}
