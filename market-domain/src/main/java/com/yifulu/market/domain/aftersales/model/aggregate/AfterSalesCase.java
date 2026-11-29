package com.yifulu.market.domain.aftersales.model.aggregate;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
@AggregateCode("AfterSalesCase")
public record AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
        RefundBudget.Allocation allocation, String reason, List<String> evidenceIds,
        String state, String decisionReason, String returnCarrier, String returnTracking,
        Instant createdAt, Instant reviewDeadline, List<TimelineEntry> timeline) implements Aggregate {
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
    public AfterSalesCase {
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
                status, note, carrier, tracking, createdAt, deadline, append(entry));
    }
    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline) {
        return review(approved, note, appealDeadline, null);
    }
    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline, TimelineEntry entry) {
        require(state.equals("APPLIED") || state.equals("DISPUTED"), "INVALID_AFTERSALES_STATE");
        Checks.text(note, "DECISION_REASON", 1000);
        boolean returnAlreadyShipped = returnTracking != null && !returnTracking.isBlank();
        String target = approved
                ? (type.equals("RETURN_REFUND") && !returnAlreadyShipped ? "RETURN_REQUIRED" : "APPROVED")
                : (state.equals("DISPUTED") ? "CLOSED" : "REJECTED");
        TimelineEntry actual = entry == null
                ? null
                : new TimelineEntry(entry.occurredAt(), entry.actorId(), entry.actorRole(), entry.action(), target,
                        note);
        Instant nextDeadline = approved || target.equals("CLOSED") ? reviewDeadline : appealDeadline;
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
        require(Set.of("APPLIED", "REJECTED", "DISPUTED", "RETURN_REQUIRED").contains(state),
                "AFTERSALES_CANNOT_WITHDRAW");
        return copy("CLOSED", decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }
}
