package com.yifulu.market.cases;

import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.service.RefundFulfillmentAllocation;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** Derive only quantities that must belong to a source in every possible allocation. */
record HistoricalRefundAllocation(RefundFulfillmentAllocation fulfillment, Map<String, Map<String, Integer>> parcels,
        Map<String, RefundBudget.PendingLine> pending) {
    static HistoricalRefundAllocation plan(TradeOrder order, AfterSalesCase after, List<Shipment> shipments,
            List<AfterSalesCase> active) {
        var unshipped = new TreeMap<String, Integer>();
        var transit = new TreeMap<String, Integer>();
        var pickup = new TreeMap<String, Integer>();
        var cancellations = new TreeMap<String, Map<String, Integer>>();
        var parcels = new TreeMap<String, Map<String, Integer>>();
        var pending = new TreeMap<String, RefundBudget.PendingLine>();
        for (var item : after.allocation().quantities().entrySet()) {
            String line = item.getKey();
            var sources = capacities(order, line, shipments);
            for (var other : active) {
                if (other.id().equals(after.id()))
                    continue;
                var target = other.refundTarget();
                if (target == null) {
                    if (other.type().equals("RETURN_REFUND"))
                        sources.merge(RefundBudget.RECEIVED, -other.allocation().quantities().getOrDefault(line, 0),
                                Integer::sum);
                    continue;
                }
                sources.merge(RefundBudget.RECEIVED, -target.postReceipt().getOrDefault(line, 0), Integer::sum);
                if (order.delivery().method() != DeliveryMethod.PICKUP)
                    sources.merge(RefundBudget.UNSHIPPED, -target.unshipped().getOrDefault(line, 0), Integer::sum);
                if (target.shipmentByLine().containsKey(line))
                    sources.merge(target.shipmentByLine().get(line), -target.inTransit().get(line), Integer::sum);
            }
            sources.values().removeIf(n -> n <= 0);
            long total = sources.values().stream().mapToLong(Integer::longValue).sum();
            int quantity = item.getValue();
            require(total >= quantity, "INCONSISTENT_HISTORICAL_REFUND");
            int unresolved = quantity;
            for (var source : sources.entrySet()) {
                int certain = (int) Math.max(0L, quantity - (total - source.getValue()));
                if (certain == 0)
                    continue;
                unresolved -= certain;
                source.setValue(source.getValue() - certain);
                String id = source.getKey();
                if (id.equals(RefundBudget.RECEIVED))
                    continue;
                if (id.equals(RefundBudget.UNSHIPPED)) {
                    unshipped.merge(line, certain, Math::addExact);
                } else if (order.delivery().method() == DeliveryMethod.PICKUP) {
                    unshipped.merge(line, certain, Math::addExact);
                    pickup.merge(line, certain, Math::addExact);
                    cancellations.computeIfAbsent(id, k -> new TreeMap<>()).put(line, certain);
                } else {
                    transit.merge(line, certain, Math::addExact);
                    parcels.computeIfAbsent(id, k -> new TreeMap<>()).put(line, certain);
                }
            }
            if (unresolved > 0) {
                sources.values().removeIf(n -> n == 0);
                pending.put(line, new RefundBudget.PendingLine(unresolved, sources));
            }
        }
        return new HistoricalRefundAllocation(
                new RefundFulfillmentAllocation(unshipped, transit, pickup, cancellations),
                parcels, pending);
    }

    static Map<String, Integer> capacities(TradeOrder order, String line, List<Shipment> shipments) {
        var sources = new TreeMap<String, Integer>();
        var budget = order.refundBudget();
        sources.put(RefundBudget.UNSHIPPED, order.line(line).quantity() - order.shipped().getOrDefault(line, 0)
                - budget.unshippedRefundedQty().getOrDefault(line, 0));
        sources.put(RefundBudget.RECEIVED, order.received().getOrDefault(line, 0) - budget.confirmedReceived(line));
        var balance = OrderShipments.refundBalance(order, shipments, line);
        int overall = order.shipped().getOrDefault(line, 0) - order.received().getOrDefault(line, 0)
                - budget.inTransitRefundedQty().getOrDefault(line, 0);
        balance.remainingByShipment().forEach((id, count) -> sources.put(id, Math.min(count, overall)));
        return sources;
    }
}
