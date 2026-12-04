package com.yifulu.market.cases;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.domain.aftersales.service.HistoricalParcelRefunds;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Consumer;
import com.yifulu.market.types.Codec;
import com.yifulu.market.api.dto.ScalarRequests.AttributeRefundSource;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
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
            if (after.orderId().equals(order.id()) && after.typeEnum().isRefundOnly()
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
            Instant occurredAt, Set<String> lines, List<Shipment> parcels) {
        var byLine = new TreeMap<String, Set<String>>();
        var unordered = new TreeSet<String>();
        if (!lines.isEmpty()) {
            // A held refund prevents new shipments. Under the order lock the parcels already present
            // when the case opened are known even when every operation has the same clock timestamp.
            Map<String, Instant> created = null;
            if (occurredAt.isBefore(after.createdAt())) {
                var ids = new HashSet<String>();
                parcels.forEach(parcel -> ids.add(parcel.id()));
                created = creationTimes(tx, order, ids);
            }
            for (var parcel : parcels) {
                if (parcel.refundCasesBeforeDispatch().contains(after.id()))
                    continue;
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
        return new AfterSalesCase.ParcelRefundFact(occurredAt, Map.of(), byLine, unordered, Map.of());
    }

    private record LineShipmentSummary(
            int missing,
            Map<String, Integer> remaining,
            Map<String, Integer> attributed,
            Set<String> relevantShipmentIds) {}

    private record ClaimParcelSets(
            Set<String> possible,
            Set<String> proven,
            Map<String, Integer> booked) {}

    private static final class HistoricalRefundCache {
        private final ReadRepository tx;
        private final Codec codec;
        private final TradeOrder order;
        private final List<AfterSalesCase> cases;
        private final Set<String> shipmentIds;
        private Map<String, List<AttributeRefundSource>> sourceReviews;
        private Map<String, Instant> creationTimes;

        private HistoricalRefundCache(
                ReadRepository tx,
                Codec codec,
                TradeOrder order,
                List<AfterSalesCase> cases,
                Set<String> shipmentIds) {
            this.tx = tx;
            this.codec = codec;
            this.order = order;
            this.cases = cases;
            this.shipmentIds = shipmentIds;
        }

        private Map<String, List<AttributeRefundSource>> sourceReviews() {
            if (sourceReviews == null) {
                var historicIds = new HashSet<String>();
                cases.forEach(c -> historicIds.add(c.id()));
                sourceReviews = OrderShipments.sourceReviews(tx, codec, order, historicIds);
            }
            return sourceReviews;
        }

        private Map<String, Instant> creationTimes() {
            if (creationTimes == null) {
                creationTimes = OrderShipments.creationTimes(tx, order, shipmentIds);
            }
            return creationTimes;
        }

        private Set<String> shipmentIds() {
            return shipmentIds;
        }
    }

    static TransitRefundBalance refundBalance(ReadRepository tx, Codec codec, TradeOrder order,
            List<Shipment> shipments,
            String line) {
        LineShipmentSummary summary = summarizeShipmentsForLine(order, shipments, line);
        if (summary.missing() <= 0)
            return TransitRefundBalance.unresolved(summary.missing(), summary.remaining());
        List<AfterSalesCase> cases = listRefundedTransitCases(tx, order, line);
        var cache = new HistoricalRefundCache(tx, codec, order, cases, summary.relevantShipmentIds());
        var claims = new ArrayList<HistoricalParcelRefunds.Claim>();
        for (var after : cases) {
            HistoricalParcelRefunds.Claim claim = buildHistoricalClaim(tx, order, shipments, line, after, cache);
            if (claim != null)
                claims.add(claim);
        }
        return HistoricalParcelRefunds.balance(summary.missing(), summary.remaining(), summary.attributed(), claims);
    }

    private static LineShipmentSummary summarizeShipmentsForLine(
            TradeOrder order, List<Shipment> shipments, String line) {
        int missing = order.refundBudget().inTransitRefundedQty().getOrDefault(line, 0);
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
        return new LineShipmentSummary(missing, remaining, attributed, ids);
    }

    private static List<AfterSalesCase> listRefundedTransitCases(ReadRepository tx, TradeOrder order, String line) {
        var cases = new ArrayList<AfterSalesCase>();
        scan(tx, AfterSalesCase.class, order.ownerId(), order.merchantId(), "REFUNDED", after -> {
            if (after.orderId().equals(order.id()) && after.typeEnum().isRefundOnly()
                    && transitQuantity(after, line) > 0)
                cases.add(after);
        });
        return cases;
    }

    private static HistoricalParcelRefunds.Claim buildHistoricalClaim(
            ReadRepository tx,
            TradeOrder order,
            List<Shipment> shipments,
            String line,
            AfterSalesCase after,
            HistoricalRefundCache cache) {
        var fact = after.parcelRefundFact();
        int quantity = transitQuantity(after, line);
        var reviewed = parcelQuantities(after.reviewedParcels(), line);
        boolean mixed = fact == null && after.refundTarget() == null;
        if (fact == null) {
            var pending = order.refundBudget().pendingAttribution().getOrDefault(after.id(), Map.of()).get(line);
            if (pending != null)
                quantity -= pending.quantity();
        }
        if (mixed) {
            quantity = applyHistoricalSourceReviews(after.id(), line, cache.sourceReviews(), reviewed, quantity);
        }
        if (quantity <= 0)
            return null;
        String selected = after.refundTarget() == null ? null : after.refundTarget().shipmentByLine().get(line);
        ClaimParcelSets parcels = resolveClaimParcelSets(tx, order, line, after, fact, selected, cache);
        if (parcels == null)
            return null;
        for (var shipment : shipments) {
            if (shipment.refundCasesBeforeDispatch().contains(after.id())) {
                parcels.possible().remove(shipment.id());
                parcels.proven().remove(shipment.id());
            }
        }
        if (selected != null) {
            parcels.possible().retainAll(Set.of(selected));
            parcels.proven().retainAll(parcels.possible());
            parcels.booked().putIfAbsent(selected, quantity);
        }
        return new HistoricalParcelRefunds.Claim(after.id(), quantity, mixed,
                parcels.booked(), parcels.possible(), parcels.proven(), reviewed);
    }

    private static int applyHistoricalSourceReviews(
            String caseId,
            String line,
            Map<String, List<AttributeRefundSource>> oldReviews,
            Map<String, Integer> reviewed,
            int initialQuantity) {
        int quantity = initialQuantity;
        for (var review : oldReviews.getOrDefault(caseId, List.of())) {
            if (!line.equals(review.lineId()))
                continue;
            if (RefundBudget.UNSHIPPED.equals(review.source()) || RefundBudget.RECEIVED.equals(review.source()))
                quantity -= review.quantity();
            else
                reviewed.merge(review.source(), review.quantity(), Math::addExact);
        }
        return quantity;
    }

    private static ClaimParcelSets resolveClaimParcelSets(
            ReadRepository tx,
            TradeOrder order,
            String line,
            AfterSalesCase after,
            AfterSalesCase.ParcelRefundFact fact,
            String selected,
            HistoricalRefundCache cache) {
        var possible = new HashSet<String>();
        var proven = new HashSet<String>();
        var booked = new TreeMap<String, Integer>();
        if (fact != null) {
            possible.addAll(fact.outstandingByLine().getOrDefault(line, Set.of()));
            proven.addAll(possible);
            proven.removeAll(fact.unordered());
            booked.putAll(parcelQuantities(fact.bookedByParcel(), line));
            return new ClaimParcelSets(possible, proven, booked);
        }
        var refund = tx.find(RefundOrder.class, "refund_" + after.id())
                .filter(r -> r.isSucceeded() && after.id().equals(r.afterSalesId())
                        && order.id().equals(r.orderId()) && order.ownerId().equals(r.ownerId())
                        && order.merchantId().equals(r.merchantId()));
        if (refund.isEmpty())
            return null;
        var chronology = historicalChronology(after, refund.get(), cache.shipmentIds(), cache.creationTimes(),
                selected);
        possible.addAll(chronology.possible());
        proven.addAll(chronology.proven());
        return new ClaimParcelSets(possible, proven, booked);
    }

    record ParcelChronology(Set<String> possible, Set<String> proven) {}

    static ParcelChronology historicalSourceChronology(ReadRepository tx, TradeOrder order, AfterSalesCase after,
            List<Shipment> shipments) {
        var refund = tx.get(RefundOrder.class, "refund_" + after.id());
        BusinessException.require(refund.stateEnum() == RefundOrderState.SUCCEEDED
                && after.id().equals(refund.afterSalesId()) && order.id().equals(refund.orderId())
                && order.merchantId().equals(refund.merchantId()) && order.ownerId().equals(refund.ownerId()),
                PaymentErrorCode.REFUND_FACT_MISMATCH);
        var ids = new HashSet<String>();
        for (var parcel : shipments)
            if (!parcel.refundCasesBeforeDispatch().contains(after.id()))
                ids.add(parcel.id());
        return historicalChronology(after, refund, ids, creationTimes(tx, order, ids), null);
    }

    private static ParcelChronology historicalChronology(AfterSalesCase after, RefundOrder refund, Set<String> ids,
            Map<String, Instant> created, String selected) {
        Instant at = refund.providerRefundedAt();
        Instant confirmed = refund.confirmedAt();
        // Old codecs can substitute local confirmation for an absent channel time.
        Instant prior = at != null && at.equals(confirmed) && after.createdAt().isBefore(at) ? after.createdAt() : at;
        var possible = new HashSet<String>();
        var proven = new HashSet<String>();
        for (String id : ids) {
            Instant sent = created.get(id);
            if (sent != null && (at != null && sent.isAfter(at) || confirmed != null && sent.isAfter(confirmed)))
                continue;
            possible.add(id);
            if (sent != null && prior != null && sent.isBefore(prior)
                    || id.equals(selected) && at != null && !at.isBefore(after.createdAt()))
                proven.add(id);
        }
        return new ParcelChronology(possible, proven);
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
            if (OutboxEventType.GOODS_SHIPPED.eventCode().equals(event.eventType())
                    && Aggregate.typeCode(Shipment.class).equals(event.aggregateType())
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
                    .filter(shipment -> shipment.orderId().equals(order.id())
                            && shipment.stateEnum() != ShipmentState.CANCELLED)
                    .forEach(shipments::add);
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return shipments;
    }

}
