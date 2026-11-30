package com.yifulu.market.cases;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.operations.model.aggregate.Records.OutboxEvent;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.aftersales.service.HistoricalParcelRefunds;
import java.time.Instant;
import java.util.*;
import java.util.function.Consumer;
import com.yifulu.market.types.Codec;
import com.yifulu.market.api.dto.ScalarRequests.AttributeRefundSource;
import com.yifulu.market.domain.operations.model.aggregate.Records.ReviewRecord;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;

final class OrderShipments {
    private OrderShipments() {
    }
    static Set<String> settledBeforeDispatch(ReadRepository tx, TradeOrder order, Set<String> lines) {
        if (lines.stream().noneMatch(line -> order.refundBudget().inTransitRefundedQty().getOrDefault(line, 0) > 0))
            return Set.of();
        var ids = new TreeSet<String>();
        scan(tx, AfterSalesCase.class, order.ownerId(), order.merchantId(), "REFUNDED", after -> {
            if (after.orderId().equals(order.id()) && after.type().equals("REFUND_ONLY")
                    && lines.stream().anyMatch(line -> transitQuantity(after, line) > 0))
                ids.add(after.id());
        });
        return ids;
    }

    static int outstanding(Shipment shipment, String line) {
        return shipment.quantities().getOrDefault(line, 0) - shipment.received().getOrDefault(line, 0)
                - shipment.inTransitRefunded().getOrDefault(line, 0);
    }

    static AfterSalesCase.ParcelRefundFact captureRefundFact(ReadRepository tx, TradeOrder order, AfterSalesCase after,
            Instant occurredAt, Map<String, Integer> inTransit, Set<String> pendingLines,
            Map<String, Map<String, Integer>> booked) {
        var lines = new HashSet<>(inTransit.keySet());
        lines.addAll(pendingLines);
        var byLine = new TreeMap<String, Set<String>>();
        var unordered = new TreeSet<String>();
        if (!lines.isEmpty()) {
            // A held refund prevents new shipments. Under the order lock the parcels already present
            // when the case opened are known even when every operation has the same clock timestamp.
            var parcels = list(tx, order);
            Map<String, Instant> created = null;
            if (occurredAt.isBefore(after.createdAt())) {
                var ids = new HashSet<String>();
                parcels.forEach(parcel -> ids.add(parcel.id()));
                created = creationTimes(tx, order, ids);
            }
            for (var parcel : parcels) {
                if (created != null) {
                    Instant sent = created.get(parcel.id());
                    if (sent != null && sent.isAfter(occurredAt))
                        continue;
                    if (sent == null || sent.equals(occurredAt))
                        unordered.add(parcel.id());
                }
                for (String line : lines) {
                    if (outstanding(parcel, line) > 0)
                        byLine.computeIfAbsent(line, ignored -> new TreeSet<>()).add(parcel.id());
                }
            }
        }
        return new AfterSalesCase.ParcelRefundFact(occurredAt, inTransit, byLine, unordered, booked);
    }

    static TransitRefundBalance refundBalance(ReadRepository tx, Codec codec, TradeOrder order,
            List<Shipment> shipments,
            String line) {
        int total = order.refundBudget().inTransitRefundedQty().getOrDefault(line, 0);
        int missing = total;
        var remaining = new TreeMap<String, Integer>();
        var attributed = new TreeMap<String, Integer>();
        var ids = new TreeSet<String>();
        for (var shipment : shipments) {
            int booked = shipment.inTransitRefunded().getOrDefault(line, 0);
            missing -= booked;
            if (booked > 0)
                attributed.put(shipment.id(), booked);
            int available = outstanding(shipment, line);
            if (available > 0)
                remaining.put(shipment.id(), available);
            if (available > 0 || booked > 0)
                ids.add(shipment.id());
        }
        if (missing <= 0)
            return TransitRefundBalance.unresolved(missing, remaining);
        var cases = new ArrayList<AfterSalesCase>();
        scan(tx, AfterSalesCase.class, order.ownerId(), order.merchantId(), "REFUNDED", after -> {
            if (after.orderId().equals(order.id()) && after.type().equals("REFUND_ONLY")
                    && transitQuantity(after, line) > 0)
                cases.add(after);
        });
        Map<String, Instant> created = null;
        Map<String, List<AttributeRefundSource>> oldReviews = null;
        var claims = new ArrayList<HistoricalParcelRefunds.Claim>();
        for (var after : cases) {
            var fact = after.parcelRefundFact();
            var possible = new HashSet<String>();
            var proven = new HashSet<String>();
            var booked = new TreeMap<String, Integer>();
            int quantity = transitQuantity(after, line);
            var reviewed = parcelQuantities(after.reviewedParcels(), line);
            boolean mixed = fact == null && after.refundTarget() == null;
            if (mixed) {
                var pending = order.refundBudget().pendingAttribution().getOrDefault(after.id(), Map.of()).get(line);
                if (pending != null)
                    quantity -= pending.quantity();
                if (oldReviews == null) {
                    var historicIds = new HashSet<String>();
                    cases.forEach(c -> historicIds.add(c.id()));
                    oldReviews = sourceReviews(tx, codec, order, historicIds);
                }
                for (var review : oldReviews.getOrDefault(after.id(), List.of())) {
                    if (!line.equals(review.lineId()))
                        continue;
                    if (RefundBudget.UNSHIPPED.equals(review.source()) || RefundBudget.RECEIVED.equals(review.source()))
                        quantity -= review.quantity();
                    else
                        reviewed.merge(review.source(), review.quantity(), Math::addExact);
                }
            }
            if (fact != null) {
                possible.addAll(fact.outstandingByLine().getOrDefault(line, Set.of()));
                proven.addAll(possible);
                proven.removeAll(fact.unordered());
                booked.putAll(parcelQuantities(fact.bookedByParcel(), line));
            } else {
                var refund = tx.find(RefundOrder.class, "refund_" + after.id())
                        .filter(r -> r.state().equals("SUCCEEDED") && after.id().equals(r.afterSalesId())
                                && order.id().equals(r.orderId()) && order.ownerId().equals(r.ownerId())
                                && order.merchantId().equals(r.merchantId()));
                if (refund.isEmpty())
                    continue;
                if (created == null)
                    created = creationTimes(tx, order, ids);
                String bound = after.refundTarget() == null ? null : after.refundTarget().shipmentByLine().get(line);
                if (bound != null)
                    booked.put(bound, quantity);
                Instant at = refund.get().providerRefundedAt();
                Instant confirmed = refund.get().confirmedAt();
                // Old codecs can substitute local confirmation for an absent channel time.
                Instant prior = at != null && at.equals(confirmed) && after.createdAt().isBefore(at)
                        ? after.createdAt()
                        : at;
                for (String id : ids) {
                    Instant sent = created.get(id);
                    if (sent != null
                            && (at != null && sent.isAfter(at) || confirmed != null && sent.isAfter(confirmed)))
                        continue;
                    possible.add(id);
                    if (sent != null && prior != null && sent.isBefore(prior)
                            || id.equals(bound) && at != null && !at.isBefore(after.createdAt()))
                        proven.add(id);
                }
            }
            for (var shipment : shipments) {
                if (shipment.refundCasesBeforeDispatch().contains(after.id())) {
                    possible.remove(shipment.id());
                    proven.remove(shipment.id());
                }
            }
            claims.add(new HistoricalParcelRefunds.Claim(after.id(), quantity, mixed,
                    booked, possible, proven, reviewed));
        }
        return HistoricalParcelRefunds.balance(missing, remaining, attributed, claims);
    }

    private static Map<String, List<AttributeRefundSource>> sourceReviews(ReadRepository tx, Codec codec,
            TradeOrder order, Set<String> cases) {
        var reviews = new HashMap<String, List<AttributeRefundSource>>();
        scan(tx, ReviewRecord.class, null, order.merchantId(), "REFUND_SOURCE_ATTRIBUTED", record -> {
            if ("AfterSalesCase".equals(record.targetType()) && cases.contains(record.targetId())) {
                var command = codec.decodeSnapshot(record.snapshotJson(), AttributeRefundSource.class);
                if (record.targetId().equals(command.afterSalesId()))
                    reviews.computeIfAbsent(command.afterSalesId(), ignored -> new ArrayList<>()).add(command);
            }
        });
        return reviews;
    }

    private static Map<String, Integer> parcelQuantities(Map<String, Map<String, Integer>> parcels, String line) {
        var quantities = new TreeMap<String, Integer>();
        parcels.forEach((id, lines) -> {
            if (lines.containsKey(line))
                quantities.put(id, lines.get(line));
        });
        return quantities;
    }

    private static int transitQuantity(AfterSalesCase after, String line) {
        if (after.parcelRefundFact() != null)
            return after.parcelRefundFact().inTransit().getOrDefault(line, 0);
        if (after.refundTarget() != null)
            return after.refundTarget().inTransit().getOrDefault(line, 0);
        return after.allocation().quantities().getOrDefault(line, 0);
    }

    private static Map<String, Instant> creationTimes(ReadRepository tx, TradeOrder order, Set<String> ids) {
        var times = new HashMap<String, Instant>();
        scan(tx, OutboxEvent.class, null, order.merchantId(), null, event -> {
            if (event.eventType().equals("GoodsShipped") && event.aggregateType().equals("Shipment")
                    && event.aggregateVersion() == 0 && ids.contains(event.aggregateId())
                    && order.ownerId().equals(event.payload().get("ownerId")))
                times.put(event.aggregateId(), event.occurredAt());
        });
        return times;
    }

    private static <T extends Aggregate> void scan(ReadRepository tx, Class<T> type, String owner, String merchant,
            String state, Consumer<T> collect) {
        String cursor = null;
        do {
            var page = tx.query(type, new Repository.Query(owner, merchant, state, cursor, 100));
            page.forEach(collect);
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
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
