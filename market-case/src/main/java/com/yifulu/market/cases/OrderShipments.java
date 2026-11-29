package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import java.util.*;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;

final class OrderShipments {
    private OrderShipments() {
    }
    static TransitRefundBalance refundBalance(TradeOrder order, List<Shipment> shipments, String lineId) {
        int unassigned = order.refundBudget().inTransitRefundedQty().getOrDefault(lineId, 0);
        var remaining = new TreeMap<String, Integer>();
        for (var shipment : shipments) {
            int attributed = shipment.inTransitRefunded().getOrDefault(lineId, 0);
            unassigned -= attributed;
            int available = shipment.quantities().getOrDefault(lineId, 0) - shipment.received().getOrDefault(lineId, 0)
                    - attributed;
            if (available > 0)
                remaining.put(shipment.id(), available);
        }
        return new TransitRefundBalance(unassigned, remaining);
    }
    static List<Shipment> list(ReadRepository tx, TradeOrder order) {
        var shipments = new ArrayList<Shipment>();
        String cursor = null;
        do {
            var page = tx.query(Shipment.class,
                    new Repository.Query(order.ownerId(), order.merchantId(), null, cursor, 100));
            page.stream()
                    .filter(shipment -> shipment.orderId().equals(order.id()) && !shipment.state().equals("CANCELLED"))
                    .forEach(shipments::add);
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return shipments;
    }

}
