package com.yifulu.market.domain.aftersales.model.aggregate;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.time.Duration;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
@AggregateCode("AfterSalesCase")
public record AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
        RefundBudget.Allocation allocation, String reason, List<String> evidenceIds,
        String state, String decisionReason, String returnCarrier, String returnTracking,
        Instant createdAt, Instant reviewDeadline, List<TimelineEntry> timeline,
        RefundTarget refundTarget, boolean legacyRestockSource, ParcelRefundFact parcelRefundFact,
        Map<String, Map<String, Integer>> reviewedParcels,
        Map<String, Integer> settledUnshippedByLine) implements Aggregate {
    public static final String ACTION_OPENED = "OPENED";
    public static final String ACTION_MERCHANT_APPROVED = "MERCHANT_APPROVED";
    public static final String ACTION_MERCHANT_REJECTED = "MERCHANT_REJECTED";
    public static final String ACTION_BUYER_DISPUTED = "BUYER_DISPUTED";
    public static final String ACTION_PLATFORM_ARBITRATED_APPROVE = "PLATFORM_ARBITRATED_APPROVE";
    public static final String ACTION_PLATFORM_ARBITRATED_REJECT = "PLATFORM_ARBITRATED_REJECT";
    public static final String ACTION_PLATFORM_ACCEPTED_RETURN = "PLATFORM_ACCEPTED_RETURN";
    public static final String ACTION_PLATFORM_REQUIRED_RESHIP = "PLATFORM_REQUIRED_RESHIP";
    public static final String ACTION_RETURN_SHIPPED = "RETURN_SHIPPED";
    public static final String ACTION_RETURN_INSPECTED = "RETURN_INSPECTED";
    public static final String ACTION_RETURN_INSPECT_REJECTED = "RETURN_INSPECT_REJECTED";
    public static final String ACTION_REFUND_REQUESTED = "REFUND_REQUESTED";
    public static final String ACTION_REFUND_CONFIRMED = "REFUND_CONFIRMED";
    public static final String ACTION_REFUND_CANCELLED = "REFUND_CANCELLED";
    public static final String ACTION_REFUND_SOURCE_ATTRIBUTED = "REFUND_SOURCE_ATTRIBUTED";
    public static final String ACTION_BUYER_WITHDREW = "BUYER_WITHDREW";
    public static final String ACTION_APPEAL_TIMEOUT_CLOSED = "APPEAL_TIMEOUT_CLOSED";
    public static final String ACTION_RETURN_TIMEOUT_CLOSED = "RETURN_TIMEOUT_CLOSED";
    public static final Set<String> TIMELINE_ACTIONS = Set.of(
            ACTION_OPENED,
            ACTION_MERCHANT_APPROVED,
            ACTION_MERCHANT_REJECTED,
            ACTION_BUYER_DISPUTED,
            ACTION_PLATFORM_ARBITRATED_APPROVE,
            ACTION_PLATFORM_ARBITRATED_REJECT,
            ACTION_PLATFORM_ACCEPTED_RETURN,
            ACTION_PLATFORM_REQUIRED_RESHIP,
            ACTION_RETURN_SHIPPED,
            ACTION_RETURN_INSPECTED,
            ACTION_RETURN_INSPECT_REJECTED,
            ACTION_REFUND_REQUESTED,
            ACTION_REFUND_CONFIRMED,
            ACTION_REFUND_CANCELLED,
            ACTION_REFUND_SOURCE_ATTRIBUTED,
            ACTION_BUYER_WITHDREW,
            ACTION_APPEAL_TIMEOUT_CLOSED,
            ACTION_RETURN_TIMEOUT_CLOSED);
    /** Scope observed under the order lock at settlement. A missing fact denotes an older writer. */
    public record ParcelRefundFact(Instant occurredAt, Map<String, Integer> inTransit,
            Map<String, Set<String>> outstandingByLine, Set<String> unordered,
            Map<String, Map<String, Integer>> bookedByParcel) {
        public ParcelRefundFact {
            Objects.requireNonNull(occurredAt);
            unordered = Set.copyOf(unordered);
            bookedByParcel = immutableQuantities(bookedByParcel);
            inTransit = Map.copyOf(inTransit);
            var lines = new TreeMap<String, Set<String>>();
            outstandingByLine.forEach((line, ids) -> lines.put(line, Set.copyOf(ids)));
            outstandingByLine = Map.copyOf(lines);
        }
        public boolean includes(String line, String parcel) {
            return outstandingByLine.getOrDefault(line, Set.of()).contains(parcel);
        }
        public ParcelRefundFact settled(Map<String, Integer> quantities, Map<String, Map<String, Integer>> booked) {
            return new ParcelRefundFact(occurredAt, quantities, outstandingByLine, unordered, booked);
        }
        public ParcelRefundFact attributed(String line, String parcel, int quantity) {
            var next = new TreeMap<>(inTransit);
            next.merge(line, quantity, Math::addExact);
            return new ParcelRefundFact(occurredAt, next, outstandingByLine, unordered,
                    addParcel(bookedByParcel, parcel, line, quantity));
        }
    }
    public AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
            RefundBudget.Allocation allocation, String reason, List<String> evidenceIds, String state,
            String decisionReason, String returnCarrier, String returnTracking, Instant createdAt,
            Instant reviewDeadline,
            List<TimelineEntry> timeline, RefundTarget refundTarget, boolean legacyRestockSource) {
        this(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, state, decisionReason,
                returnCarrier, returnTracking, createdAt, reviewDeadline, timeline, refundTarget, legacyRestockSource,
                null, Map.of(), Map.of());
    }
    public AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
            RefundBudget.Allocation allocation, String reason, List<String> evidenceIds, String state,
            String decisionReason, String returnCarrier, String returnTracking, Instant createdAt,
            Instant reviewDeadline,
            List<TimelineEntry> timeline, RefundTarget refundTarget) {
        this(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, state, decisionReason,
                returnCarrier, returnTracking, createdAt, reviewDeadline, timeline, refundTarget, false);
    }
    /** Terminal states: no further transition is allowed. */
    public static boolean isTerminal(String state) {
        return "CLOSED".equals(state) || "REFUNDED".equals(state);
    }
    public record RefundTarget(Map<String, Integer> unshipped, Map<String, Integer> postReceipt,
            Map<String, Integer> inTransit, Map<String, String> shipmentByLine) {
        public RefundTarget {
            unshipped = Map.copyOf(unshipped);
            postReceipt = Map.copyOf(postReceipt);
            inTransit = Map.copyOf(inTransit);
            shipmentByLine = Map.copyOf(shipmentByLine);
            require(inTransit.keySet().equals(shipmentByLine.keySet()), "INVALID_REFUND_SHIPMENT");
        }
    }
    public AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
            RefundBudget.Allocation allocation, String reason, List<String> evidenceIds, String state,
            String decisionReason, String returnCarrier, String returnTracking, Instant createdAt,
            Instant reviewDeadline,
            List<TimelineEntry> timeline) {
        this(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, state, decisionReason,
                returnCarrier, returnTracking, createdAt, reviewDeadline, timeline, null);
    }
    public record TimelineEntry(Instant occurredAt, String actorId, String actorRole, String action, String targetState,
            String note) {
        public TimelineEntry {
            Checks.notNull(occurredAt, "OCCURRED_AT");
            Checks.text(actorId, "ACTOR", 80);
            Checks.text(actorRole, "ACTOR_ROLE", 30);
            Checks.text(action, "ACTION", 60);
            Checks.text(targetState, "TARGET_STATE", 40);
            note = note == null ? "" : note;
        }
    }
    private static Map<String, Map<String, Integer>> immutableQuantities(Map<String, Map<String, Integer>> values) {
        var result = new TreeMap<String, Map<String, Integer>>();
        if (values != null)
            values.forEach((parcel, lines) -> result.put(parcel, Map.copyOf(lines)));
        return Map.copyOf(result);
    }
    private static Map<String, Map<String, Integer>> addParcel(Map<String, Map<String, Integer>> prior,
            String parcel, String line, int quantity) {
        var result = new TreeMap<>(prior);
        var lines = new TreeMap<>(prior.getOrDefault(parcel, Map.of()));
        lines.merge(line, Checks.qty(quantity), Math::addExact);
        result.put(parcel, lines);
        return result;
    }
    public AfterSalesCase reviewHistoricalParcel(String parcel, String line, int quantity) {
        require(state.equals("REFUNDED"), "INVALID_AFTERSALES_STATE");
        return new AfterSalesCase(id, version + 1, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds,
                state, decisionReason, returnCarrier, returnTracking, createdAt, reviewDeadline, timeline,
                refundTarget, legacyRestockSource, parcelRefundFact,
                addParcel(reviewedParcels, parcel, line, quantity), settledUnshippedByLine);
    }
    public AfterSalesCase {
        reviewedParcels = immutableQuantities(reviewedParcels);
        settledUnshippedByLine = settledUnshippedByLine == null ? Map.of() : Map.copyOf(settledUnshippedByLine);
        settledUnshippedByLine
                .forEach((line, qty) -> require(qty > 0 && qty <= allocation.quantities().getOrDefault(line, 0),
                        "INVALID_REFUND_ALLOCATION"));
        require(Set.of("REFUND_ONLY", "RETURN_REFUND").contains(type), "INVALID_AFTERSALES_TYPE");
        Checks.text(reason, "AFTERSALES_REASON", 1000);
        evidenceIds = List.copyOf(evidenceIds);
        require(!evidenceIds.isEmpty() && evidenceIds.size() <= 8, "EVIDENCE_REQUIRED");
        timeline = timeline == null ? List.of() : List.copyOf(timeline);
    }
    public AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
            RefundBudget.Allocation allocation, String reason, List<String> evidenceIds,
            String state, String decisionReason, String returnCarrier, String returnTracking,
            Instant createdAt, Instant reviewDeadline) {
        this(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, state, decisionReason,
                returnCarrier, returnTracking, createdAt, reviewDeadline, List.of());
    }
    private List<TimelineEntry> append(TimelineEntry entry) {
        if (entry == null)
            return timeline;
        var next = new ArrayList<TimelineEntry>(timeline.size() + 1);
        next.addAll(timeline);
        next.add(entry);
        return next;
    }
    private AfterSalesCase copy(String status, String note, String carrier, String tracking, Instant deadline,
            TimelineEntry entry) {
        return new AfterSalesCase(id, version + 1, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds,
                status, note, carrier, tracking, createdAt, deadline, append(entry), refundTarget, legacyRestockSource,
                parcelRefundFact, reviewedParcels, settledUnshippedByLine);
    }
    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline) {
        return review(approved, note, appealDeadline, null);
    }
    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline, TimelineEntry entry) {
        return review(approved, note, appealDeadline, entry, null);
    }
    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline, TimelineEntry entry,
            String returnDisposition) {
        require(state.equals("APPLIED") || state.equals("DISPUTED"), "INVALID_AFTERSALES_STATE");
        Checks.text(note, "DECISION_REASON", 1000);
        boolean disputedReturn = type.equals("RETURN_REFUND") && state.equals("DISPUTED") && returnTracking != null;
        if (returnDisposition != null)
            require(approved && disputedReturn && Set.of("ACCEPT_RETURN", "REQUIRE_RESHIP").contains(returnDisposition),
                    "INVALID_RETURN_DISPOSITION");
        boolean acceptReturn = disputedReturn && !"REQUIRE_RESHIP".equals(returnDisposition);
        String target = approved
                ? (type.equals("RETURN_REFUND") && !acceptReturn ? "RETURN_REQUIRED" : "APPROVED")
                : (state.equals("DISPUTED") ? "CLOSED" : "REJECTED");
        String action = entry == null ? null : entry.action();
        if (approved && disputedReturn)
            action = acceptReturn ? ACTION_PLATFORM_ACCEPTED_RETURN : ACTION_PLATFORM_REQUIRED_RESHIP;
        TimelineEntry actual = entry == null
                ? null
                : new TimelineEntry(entry.occurredAt(), entry.actorId(), entry.actorRole(), action, target, note);
        Instant nextDeadline = approved || target.equals("CLOSED") ? reviewDeadline : appealDeadline;
        if (target.equals("RETURN_REQUIRED"))
            return copy(target, note, null, null, nextDeadline, actual);
        return copy(target, note, returnCarrier, returnTracking, nextDeadline, actual);
    }
    public AfterSalesCase dispute(String note) {
        return dispute(note, null);
    }
    public AfterSalesCase dispute(String note, TimelineEntry entry) {
        require(state.equals("REJECTED"), "INVALID_AFTERSALES_STATE");
        Checks.text(note, "DISPUTE_REASON", 1000);
        return copy("DISPUTED", note, returnCarrier, returnTracking, reviewDeadline, entry);
    }
    public AfterSalesCase returnGoods(String carrier, String tracking) {
        return returnGoods(carrier, tracking, null);
    }
    public AfterSalesCase returnGoods(String carrier, String tracking, TimelineEntry entry) {
        require(state.equals("RETURN_REQUIRED"), "INVALID_AFTERSALES_STATE");
        if (entry != null)
            require(!returnShipmentOverdue(entry.occurredAt()), "RETURN_SHIPMENT_WINDOW_EXPIRED");
        Checks.text(carrier, "CARRIER", 80);
        Checks.text(tracking, "TRACKING", 100);
        return copy("RETURN_IN_TRANSIT", decisionReason, carrier, tracking, reviewDeadline, entry);
    }
    public AfterSalesCase inspectReturn(String note) {
        return inspectReturn(true, note, reviewDeadline, null);
    }
    public AfterSalesCase inspectReturn(String note, TimelineEntry entry) {
        return inspectReturn(true, note, reviewDeadline, entry);
    }
    public AfterSalesCase inspectReturn(boolean approved, String note, Instant appealDeadline, TimelineEntry entry) {
        require(state.equals("RETURN_IN_TRANSIT"), "INVALID_AFTERSALES_STATE");
        Checks.text(note, "INSPECTION", 1000);
        String target = approved ? "APPROVED" : "REJECTED";
        TimelineEntry actual = entry == null
                ? null
                : new TimelineEntry(entry.occurredAt(), entry.actorId(), entry.actorRole(), entry.action(), target,
                        note);
        Instant nextDeadline = approved ? reviewDeadline : Checks.notNull(appealDeadline, "APPEAL_DEADLINE");
        return copy(target, note, returnCarrier, returnTracking, nextDeadline, actual);
    }
    public AfterSalesCase refundRequested() {
        return refundRequested(null);
    }
    public AfterSalesCase refundRequested(TimelineEntry entry) {
        require(state.equals("APPROVED"), "AFTERSALES_NOT_APPROVED");
        return copy("REFUNDING", decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }
    public AfterSalesCase attributeRefund(TimelineEntry entry) {
        require(state.equals("REFUNDED") && type.equals("REFUND_ONLY") && refundTarget == null,
                "INVALID_AFTERSALES_STATE");
        return copy(state, decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }
    public AfterSalesCase withParcelRefundFact(ParcelRefundFact fact) {
        return withSettlementFacts(fact, settledUnshippedByLine);
    }
    public AfterSalesCase withSettlementFacts(ParcelRefundFact fact, Map<String, Integer> creditedUnshipped) {
        require(state.equals("REFUNDED"), "INVALID_AFTERSALES_STATE");
        return new AfterSalesCase(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds,
                state, decisionReason, returnCarrier, returnTracking, createdAt, reviewDeadline, timeline,
                refundTarget, legacyRestockSource, fact, reviewedParcels, creditedUnshipped);
    }
    public AfterSalesCase refunded() {
        return refunded(null);
    }
    public AfterSalesCase refunded(TimelineEntry entry) {
        require(state.equals("REFUNDING"), "INVALID_AFTERSALES_STATE");
        return copy("REFUNDED", decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }
    public AfterSalesCase cancelRefund(TimelineEntry entry) {
        require(state.equals("REFUNDING"), "INVALID_AFTERSALES_STATE");
        return copy("CLOSED", decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }
    public AfterSalesCase withdraw() {
        return withdraw(null);
    }
    public AfterSalesCase withdraw(TimelineEntry entry) {
        require(Set.of("APPLIED", "REJECTED", "DISPUTED", "RETURN_REQUIRED", "APPROVED").contains(state),
                "AFTERSALES_CANNOT_WITHDRAW");
        return copy("CLOSED", decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }
    public boolean returnShipmentOverdue(Instant now) {
        if (!state.equals("RETURN_REQUIRED") || timeline.isEmpty())
            return false;
        var decision = timeline.get(timeline.size() - 1);
        return decision.targetState().equals("RETURN_REQUIRED")
                && !now.isBefore(decision.occurredAt().plus(Duration.ofDays(7)));
    }
    public boolean windowExpired(Instant now) {
        return state.equals("REJECTED") && !now.isBefore(reviewDeadline) || returnShipmentOverdue(now);
    }
}
