package com.yifulu.market.cases;

import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.trade.service.RefundFulfillmentAllocation;
import com.yifulu.market.domain.trade.service.RefundSourceCapacity;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.BusinessException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import com.yifulu.market.domain.shared.ReadRepository;
import static com.yifulu.market.types.BusinessException.require;

/** Derive only quantities that must belong to a source in every possible allocation. */
record HistoricalRefundAllocation(RefundFulfillmentAllocation fulfillment, Map<String, Map<String, Integer>> parcels,
        Map<String, RefundBudget.PendingLine> pending) {
    static HistoricalRefundAllocation plan(ReadRepository tx, Codec codec, TradeOrder order, AfterSalesCase after,
            List<Shipment> shipments,
            List<AfterSalesCase> active, AfterSalesCase.ParcelRefundFact fact) {
        var unshipped = new TreeMap<String, Integer>();
        var transit = new TreeMap<String, Integer>();
        var pickup = new TreeMap<String, Integer>();
        var cancellations = new TreeMap<String, Map<String, Integer>>();
        var parcels = new TreeMap<String, Map<String, Integer>>();
        var pending = new TreeMap<String, RefundBudget.PendingLine>();
        for (var item : after.allocation().quantities().entrySet()) {
            String line = item.getKey();
            var capacity = capacity(tx, codec, order, line, shipments, active, after.id());
            var candidates = chronologicalSources(capacity.physical(), fact, line);
            RefundSourceCapacity.HistoricalSplit split;
            try {
                split = capacity.split(item.getValue(), candidates);
            } catch (BusinessException ex) {
                if (candidates.equals(capacity.physical())
                        || !TradeErrorCode.INCONSISTENT_HISTORICAL_REFUND.code().equals(ex.code()))
                    throw ex;
                // Distinguish a chronological contradiction from an inconsistent order ledger.
                capacity.split(item.getValue());
                pending.put(line, RefundBudget.PendingLine.conflicting(item.getValue()));
                continue;
            }
            split.pending().ifPresent(value -> pending.put(line, value));
            for (var source : split.certain().entrySet()) {
                String id = source.getKey();
                int certain = source.getValue();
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
                    if (!fact.unordered().contains(id))
                        parcels.computeIfAbsent(id, k -> new TreeMap<>()).put(line, certain);
                }
            }
        }
        return new HistoricalRefundAllocation(
                new RefundFulfillmentAllocation(unshipped, transit, pickup, cancellations),
                parcels, pending);
    }

    static Map<String, Integer> options(ReadRepository tx, Codec codec, TradeOrder order, String line,
            List<Shipment> shipments,
            List<AfterSalesCase> active, AfterSalesCase after) {
        var pending = order.refundBudget().pendingAttribution().getOrDefault(after.id(), Map.of()).get(line);
        if (pending == null || pending.sources().isEmpty() || after.refundTarget() != null)
            return Map.of();
        var sources = new TreeMap<>(pending.sources());
        var proven = new HashSet<>(sources.keySet());
        if (order.delivery().method() == DeliveryMethod.SHIP) {
            var fact = after.parcelRefundFact();
            if (fact == null) {
                var chronology = OrderShipments.historicalSourceChronology(tx, order, after, shipments);
                sources.keySet().retainAll(withNonParcelSources(chronology.possible()));
                proven.retainAll(withNonParcelSources(chronology.proven()));
            } else {
                sources.keySet().retainAll(withNonParcelSources(fact.outstandingByLine().getOrDefault(line, Set.of())));
                proven.removeAll(fact.unordered());
            }
        }
        var capacity = capacity(tx, codec, order, line, shipments, active, after.id());
        var options = new TreeMap<String, Integer>();
        try {
            var range = capacity.range(pending.quantity(), sources);
            for (String id : sources.keySet()) {
                int max = range.maximum(id);
                if (max > 0 && proven.contains(id))
                    options.put(id, max);
            }
        } catch (BusinessException ex) {
            if (sources.equals(pending.sources())
                    || !TradeErrorCode.INCONSISTENT_HISTORICAL_REFUND.code().equals(ex.code()))
                throw ex;
        }
        return options;
    }

    private static Map<String, Integer> chronologicalSources(Map<String, Integer> sources,
            AfterSalesCase.ParcelRefundFact fact, String line) {
        if (fact == null)
            return sources;
        var eligible = new TreeMap<>(sources);
        eligible.keySet().retainAll(withNonParcelSources(fact.outstandingByLine().getOrDefault(line, Set.of())));
        return eligible;
    }

    private static Set<String> withNonParcelSources(Set<String> parcels) {
        var sources = new HashSet<>(parcels);
        sources.add(RefundBudget.RECEIVED);
        sources.add(RefundBudget.UNSHIPPED);
        return sources;
    }

    static Map<String, Integer> physical(TradeOrder order, String line, List<Shipment> shipments) {
        var parcels = new TreeMap<String, Integer>();
        int missing = order.refundBudget().inTransitRefundedQty().getOrDefault(line, 0);
        for (var shipment : shipments) {
            int remaining = OrderShipments.outstanding(shipment, line);
            if (remaining > 0)
                parcels.put(shipment.id(), remaining);
            missing -= shipment.inTransitRefunded().getOrDefault(line, 0);
        }
        if (missing > 0) {
            int remaining = order.shipped().getOrDefault(line, 0) - order.received().getOrDefault(line, 0)
                    - order.refundBudget().inTransitRefundedQty().getOrDefault(line, 0);
            parcels.replaceAll((id, count) -> Math.min(count, remaining));
        }
        return physical(order, line, parcels);
    }

    private static Map<String, Integer> physical(TradeOrder order, String line, Map<String, Integer> parcels) {
        var sources = new TreeMap<>(parcels);
        var budget = order.refundBudget();
        sources.put(RefundBudget.UNSHIPPED, order.line(line).quantity() - order.shipped().getOrDefault(line, 0)
                - budget.unshippedRefundedQty().getOrDefault(line, 0));
        sources.put(RefundBudget.RECEIVED, order.received().getOrDefault(line, 0) - budget.confirmedReceived(line));
        sources.values().removeIf(n -> n <= 0);
        return sources;
    }

    /** An unassigned old transit refund consumes one unit across its parcels, just as an
     * active pickup hold consumes one unit across unshipped goods and ready parcels. */
    static RefundSourceCapacity capacity(ReadRepository tx, Codec codec, TradeOrder order, String line,
            List<Shipment> shipments,
            List<AfterSalesCase> active, String caseId) {
        var claims = new ArrayList<RefundBudget.PendingLine>();
        var transit = OrderShipments.refundBalance(tx, codec, order, shipments, line);
        var physical = physical(order, line, transit.remainingByShipment());
        if (transit.unassigned() > 0)
            claims.add(new RefundBudget.PendingLine(transit.unassigned(), transit.possibleCapacity()));
        var pickup = new TreeMap<>(physical);
        pickup.remove(RefundBudget.RECEIVED);
        for (var other : active) {
            if (other.id().equals(caseId))
                continue;
            var target = other.refundTarget();
            if (target == null) {
                if (other.typeEnum().isReturnRefund())
                    reserve(physical, RefundBudget.RECEIVED, other.allocation().quantities().getOrDefault(line, 0));
                continue;
            }
            reserve(physical, RefundBudget.RECEIVED, target.postReceipt().getOrDefault(line, 0));
            int pre = target.unshipped().getOrDefault(line, 0);
            if (pre > 0 && order.delivery().method() == DeliveryMethod.PICKUP)
                claims.add(new RefundBudget.PendingLine(pre, pickup));
            else
                reserve(physical, RefundBudget.UNSHIPPED, pre);
            reserve(physical, target.shipmentByLine().get(line), target.inTransit().getOrDefault(line, 0));
        }
        order.refundBudget().pendingAttribution().forEach((id, lines) -> {
            if (!id.equals(caseId) && lines.containsKey(line) && !lines.get(line).sources().isEmpty())
                claims.add(lines.get(line));
        });
        return new RefundSourceCapacity(physical, claims);
    }

    private static void reserve(Map<String, Integer> physical, String source, int quantity) {
        if (quantity > 0) {
            int left = physical.getOrDefault(source, 0) - quantity;
            require(left >= 0, TradeErrorCode.INCONSISTENT_HISTORICAL_REFUND);
            physical.put(source, left);
        }
    }
}
