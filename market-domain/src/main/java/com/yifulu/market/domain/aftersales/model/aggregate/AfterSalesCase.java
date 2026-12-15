package com.yifulu.market.domain.aftersales.model.aggregate;

import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesActorRole;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesResolutionMode;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesReturnDisposition;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesState;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesTimelineAction;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesType;
import com.yifulu.market.domain.aftersales.model.valobj.DamagedAssetClaim;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.Checks;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

@AggregateCode("AfterSalesCase")
public record AfterSalesCase(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String type,
        RefundBudget.Allocation allocation,
        String reason,
        List<String> evidenceIds,
        String state,
        String decisionReason,
        String returnCarrier,
        String returnTracking,
        Instant createdAt,
        Instant reviewDeadline,
        List<TimelineEntry> timeline,
        RefundTarget refundTarget,
        Map<String, Integer> settledUnshippedByLine,
        String resolutionMode,
        Map<String, Long> counterLineAmountsCents,
        List<DamagedAssetClaim> assetClaims) implements Aggregate {

    public static final String ACTION_OPENED = AfterSalesTimelineAction.OPENED.name();
    public static final String ACTION_MERCHANT_APPROVED = AfterSalesTimelineAction.MERCHANT_APPROVED.name();
    public static final String ACTION_MERCHANT_REJECTED = AfterSalesTimelineAction.MERCHANT_REJECTED.name();
    public static final String ACTION_MERCHANT_COUNTER_OFFERED = AfterSalesTimelineAction.MERCHANT_COUNTER_OFFERED
            .name();
    public static final String ACTION_BUYER_ACCEPTED_COUNTER = AfterSalesTimelineAction.BUYER_ACCEPTED_COUNTER.name();
    public static final String ACTION_BUYER_REJECTED_COUNTER = AfterSalesTimelineAction.BUYER_REJECTED_COUNTER.name();
    public static final String ACTION_BUYER_DISPUTED = AfterSalesTimelineAction.BUYER_DISPUTED.name();
    public static final String ACTION_PLATFORM_ARBITRATED_APPROVE = AfterSalesTimelineAction.PLATFORM_ARBITRATED_APPROVE
            .name();
    public static final String ACTION_PLATFORM_ARBITRATED_REJECT = AfterSalesTimelineAction.PLATFORM_ARBITRATED_REJECT
            .name();
    public static final String ACTION_PLATFORM_ACCEPTED_RETURN = AfterSalesTimelineAction.PLATFORM_ACCEPTED_RETURN
            .name();
    public static final String ACTION_PLATFORM_REQUIRED_RESHIP = AfterSalesTimelineAction.PLATFORM_REQUIRED_RESHIP
            .name();
    public static final String ACTION_RETURN_SHIPPED = AfterSalesTimelineAction.RETURN_SHIPPED.name();
    public static final String ACTION_RETURN_INSPECTED = AfterSalesTimelineAction.RETURN_INSPECTED.name();
    public static final String ACTION_RETURN_INSPECT_REJECTED = AfterSalesTimelineAction.RETURN_INSPECT_REJECTED.name();
    public static final String ACTION_REFUND_REQUESTED = AfterSalesTimelineAction.REFUND_REQUESTED.name();
    public static final String ACTION_REFUND_CONFIRMED = AfterSalesTimelineAction.REFUND_CONFIRMED.name();
    public static final String ACTION_REFUND_CANCELLED = AfterSalesTimelineAction.REFUND_CANCELLED.name();
    public static final String ACTION_REFUND_SOURCE_ATTRIBUTED = AfterSalesTimelineAction.REFUND_SOURCE_ATTRIBUTED
            .name();
    public static final String ACTION_BUYER_WITHDREW = AfterSalesTimelineAction.BUYER_WITHDREW.name();
    public static final String ACTION_APPEAL_TIMEOUT_CLOSED = AfterSalesTimelineAction.APPEAL_TIMEOUT_CLOSED.name();
    public static final String ACTION_RETURN_TIMEOUT_CLOSED = AfterSalesTimelineAction.RETURN_TIMEOUT_CLOSED.name();
    public static final Set<String> TIMELINE_ACTIONS = AfterSalesTimelineAction.codes();

    public AfterSalesCase {
        settledUnshippedByLine = settledUnshippedByLine == null ? Map.of() : Map.copyOf(settledUnshippedByLine);
        settledUnshippedByLine
                .forEach((line, qty) -> require(qty > 0 && qty <= allocation.quantities().getOrDefault(line, 0),
                        AfterSalesErrorCode.INVALID_REFUND_ALLOCATION));
        type = AfterSalesType.parse(type).name();
        state = AfterSalesState.parse(state).name();
        resolutionMode = AfterSalesResolutionMode.parseOrDefault(resolutionMode).name();
        counterLineAmountsCents = counterLineAmountsCents == null ? Map.of() : Map.copyOf(counterLineAmountsCents);
        counterLineAmountsCents.forEach((line, amount) -> require(
                line != null && !line.isBlank() && amount != null && amount > 0,
                AfterSalesErrorCode.INVALID_COUNTER_OFFER));
        assetClaims = assetClaims == null ? List.of() : List.copyOf(assetClaims);
        require(assetClaims.size() <= 50, AfterSalesErrorCode.INVALID_ASSET_CLAIMS);
        Checks.text(reason, "AFTERSALES_REASON", 1000);
        evidenceIds = List.copyOf(evidenceIds);
        require(!evidenceIds.isEmpty() && evidenceIds.size() <= 8, SharedDomainErrorCode.EVIDENCE_REQUIRED);
        timeline = timeline == null ? List.of() : List.copyOf(timeline);
    }

    public AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
            RefundBudget.Allocation allocation, String reason, List<String> evidenceIds, String state,
            String decisionReason, String returnCarrier, String returnTracking, Instant createdAt,
            Instant reviewDeadline, List<TimelineEntry> timeline, RefundTarget refundTarget,
            Map<String, Integer> settledUnshippedByLine) {
        this(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, state, decisionReason,
                returnCarrier, returnTracking, createdAt, reviewDeadline, timeline, refundTarget,
                settledUnshippedByLine, AfterSalesResolutionMode.QUANTITY_REFUND.name(), Map.of(), List.of());
    }

    public AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
            RefundBudget.Allocation allocation, String reason, List<String> evidenceIds, String state,
            String decisionReason, String returnCarrier, String returnTracking, Instant createdAt,
            Instant reviewDeadline, List<TimelineEntry> timeline, RefundTarget refundTarget) {
        this(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, state, decisionReason,
                returnCarrier, returnTracking, createdAt, reviewDeadline, timeline, refundTarget, Map.of());
    }

    public AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
            RefundBudget.Allocation allocation, String reason, List<String> evidenceIds, String state,
            String decisionReason, String returnCarrier, String returnTracking, Instant createdAt,
            Instant reviewDeadline, List<TimelineEntry> timeline) {
        this(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, state, decisionReason,
                returnCarrier, returnTracking, createdAt, reviewDeadline, timeline, null, Map.of());
    }

    public AfterSalesCase(String id, long version, String ownerId, String merchantId, String orderId, String type,
            RefundBudget.Allocation allocation, String reason, List<String> evidenceIds,
            String state, String decisionReason, String returnCarrier, String returnTracking,
            Instant createdAt, Instant reviewDeadline) {
        this(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, state, decisionReason,
                returnCarrier, returnTracking, createdAt, reviewDeadline, List.of());
    }

    /** 买家发起新售后申请，固定以 APPLIED 状态初始化并写入首条 OPENED 时间线。 */
    public static AfterSalesCase open(String id, String ownerId, String merchantId, String orderId,
            AfterSalesType type, RefundBudget.Allocation allocation, String reason, List<String> evidenceIds,
            RefundTarget refundTarget, Instant createdAt, Instant reviewDeadline) {
        return open(id, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds, refundTarget, createdAt,
                reviewDeadline, AfterSalesResolutionMode.QUANTITY_REFUND, List.of());
    }

    /** 买家发起新售后申请（支持指定赔付结算模式与受损子资产明细）。 */
    public static AfterSalesCase open(String id, String ownerId, String merchantId, String orderId,
            AfterSalesType type, RefundBudget.Allocation allocation, String reason, List<String> evidenceIds,
            RefundTarget refundTarget, Instant createdAt, Instant reviewDeadline,
            AfterSalesResolutionMode resolutionMode, List<DamagedAssetClaim> assetClaims) {
        require(type != null, AfterSalesErrorCode.INVALID_AFTERSALES_TYPE);
        AfterSalesResolutionMode effectiveMode = resolutionMode == null
                ? AfterSalesResolutionMode.QUANTITY_REFUND
                : resolutionMode;
        var openedEntry = TimelineEntry.of(createdAt, ownerId, AfterSalesActorRole.BUYER,
                AfterSalesTimelineAction.OPENED, AfterSalesState.APPLIED, reason);
        return new AfterSalesCase(id, 0, ownerId, merchantId, orderId, type.name(), allocation, reason, evidenceIds,
                AfterSalesState.APPLIED.name(), "", null, null, createdAt, reviewDeadline, List.of(openedEntry),
                refundTarget, Map.of(), effectiveMode.name(), Map.of(),
                assetClaims == null ? List.of() : assetClaims);
    }

    /** Terminal states: no further transition is allowed. */
    public static boolean isTerminal(String state) {
        return AfterSalesState.isTerminal(state);
    }

    public AfterSalesState stateEnum() {
        return AfterSalesState.parse(state);
    }

    public AfterSalesType typeEnum() {
        return AfterSalesType.parse(type);
    }

    public AfterSalesResolutionMode resolutionModeEnum() {
        return AfterSalesResolutionMode.parseOrDefault(resolutionMode);
    }

    public boolean isTerminal() {
        return stateEnum().isTerminal();
    }

    public record RefundTarget(Map<String, Integer> unshipped, Map<String, Integer> postReceipt,
            Map<String, Integer> inTransit, Map<String, String> shipmentByLine) {
        public RefundTarget {
            unshipped = Map.copyOf(unshipped);
            postReceipt = Map.copyOf(postReceipt);
            inTransit = Map.copyOf(inTransit);
            shipmentByLine = Map.copyOf(shipmentByLine);
            require(inTransit.keySet().equals(shipmentByLine.keySet()), SharedDomainErrorCode.INVALID_REFUND_SHIPMENT);
        }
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

        public static TimelineEntry of(Instant occurredAt, String actorId, AfterSalesActorRole actorRole,
                AfterSalesTimelineAction action, AfterSalesState targetState, String note) {
            Checks.notNull(actorRole, "ACTOR_ROLE");
            return of(occurredAt, actorId, actorRole.name(), action, targetState, note);
        }

        public static TimelineEntry of(Instant occurredAt, String actorId, String actorRole,
                AfterSalesTimelineAction action, AfterSalesState targetState, String note) {
            require(action != null, AfterSalesErrorCode.INVALID_AFTERSALES_ACTION);
            require(targetState != null, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
            return new TimelineEntry(occurredAt, actorId, actorRole, action.name(), targetState.name(), note);
        }
    }

    private List<TimelineEntry> append(TimelineEntry entry) {
        if (entry == null) {
            return timeline;
        }
        var next = new ArrayList<TimelineEntry>(timeline.size() + 1);
        next.addAll(timeline);
        next.add(entry);
        return next;
    }

    private AfterSalesCase copy(AfterSalesState status, String note, String carrier, String tracking, Instant deadline,
            TimelineEntry entry) {
        return copyWith(allocation, status, note, carrier, tracking, deadline, entry, counterLineAmountsCents);
    }

    private AfterSalesCase copyWith(RefundBudget.Allocation nextAllocation, AfterSalesState status, String note,
            String carrier, String tracking, Instant deadline, TimelineEntry entry,
            Map<String, Long> nextCounterAmounts) {
        return new AfterSalesCase(id, version + 1, ownerId, merchantId, orderId, type, nextAllocation, reason,
                evidenceIds, status.name(), note, carrier, tracking, createdAt, deadline, append(entry), refundTarget,
                settledUnshippedByLine, resolutionMode, nextCounterAmounts, assetClaims);
    }

    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline) {
        return review(approved, note, appealDeadline, null);
    }

    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline, TimelineEntry entry) {
        return review(approved, note, appealDeadline, entry, null);
    }

    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline, TimelineEntry entry,
            String returnDisposition) {
        return review(approved, note, appealDeadline, entry, returnDisposition, null);
    }

    public AfterSalesCase review(boolean approved, String note, Instant appealDeadline, TimelineEntry entry,
            String returnDisposition, RefundBudget.Allocation updatedAllocation) {
        AfterSalesState currentState = stateEnum();
        AfterSalesType currentType = typeEnum();
        require(currentState.isReviewable(), AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        Checks.text(note, "DECISION_REASON", 1000);
        if (updatedAllocation != null) {
            require(approved && currentState == AfterSalesState.DISPUTED && resolutionModeEnum().isAmountBased(),
                    AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        }
        boolean disputedReturn = currentType.isReturnRefund()
                && currentState == AfterSalesState.DISPUTED
                && returnTracking != null;
        AfterSalesReturnDisposition parsedDisposition = null;
        if (returnDisposition != null) {
            require(approved && disputedReturn, AfterSalesErrorCode.INVALID_RETURN_DISPOSITION);
            parsedDisposition = AfterSalesReturnDisposition.parse(returnDisposition);
        }
        boolean acceptReturn = disputedReturn
                && (parsedDisposition == null || parsedDisposition.isAcceptReturn());
        AfterSalesState target = approved
                ? (currentType.isReturnRefund() && !acceptReturn
                        ? AfterSalesState.RETURN_REQUIRED
                        : AfterSalesState.APPROVED)
                : (currentState == AfterSalesState.DISPUTED
                        ? AfterSalesState.CLOSED
                        : AfterSalesState.REJECTED);
        String action = entry == null ? null : entry.action();
        if (approved && disputedReturn) {
            action = acceptReturn ? ACTION_PLATFORM_ACCEPTED_RETURN : ACTION_PLATFORM_REQUIRED_RESHIP;
        }
        TimelineEntry actual = entry == null
                ? null
                : new TimelineEntry(entry.occurredAt(), entry.actorId(), entry.actorRole(), action, target.name(),
                        note);
        RefundBudget.Allocation effectiveAllocation = updatedAllocation != null ? updatedAllocation : allocation;
        Instant nextDeadline;
        if (target == AfterSalesState.RETURN_REQUIRED) {
            nextDeadline = actual != null ? actual.occurredAt().plus(Duration.ofDays(7)) : reviewDeadline;
            return copyWith(effectiveAllocation, target, note, null, null, nextDeadline, actual, Map.of());
        }
        nextDeadline = approved || target == AfterSalesState.CLOSED ? reviewDeadline : appealDeadline;
        return copyWith(effectiveAllocation, target, note, returnCarrier, returnTracking, nextDeadline, actual,
                Map.of());
    }

    /** 商家对定额赔偿售后单发起协商还价（总额严格低于原申请，暂不释放原预算冻结）。 */
    public AfterSalesCase counterOffer(Map<String, Long> counterAmounts, String note, Instant confirmDeadline,
            TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.APPLIED, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        require(resolutionModeEnum().isAmountBased(), AfterSalesErrorCode.COUNTER_OFFER_NOT_SUPPORTED);
        Checks.text(note, "DECISION_REASON", 1000);
        require(counterAmounts != null && !counterAmounts.isEmpty(), AfterSalesErrorCode.INVALID_COUNTER_OFFER);
        require(counterAmounts.keySet().equals(allocation.cents().keySet()),
                AfterSalesErrorCode.INVALID_COUNTER_OFFER);
        long counterTotal = 0L;
        for (var item : allocation.cents().entrySet()) {
            Long proposed = counterAmounts.get(item.getKey());
            require(proposed != null && proposed > 0L && proposed <= item.getValue(),
                    AfterSalesErrorCode.INVALID_COUNTER_OFFER);
            counterTotal = Checks.addAmount(counterTotal, proposed);
        }
        require(counterTotal < allocation.total(), AfterSalesErrorCode.INVALID_COUNTER_OFFER);
        TimelineEntry actual = entry == null
                ? null
                : new TimelineEntry(entry.occurredAt(), entry.actorId(), entry.actorRole(), entry.action(),
                        AfterSalesState.COUNTER_OFFERED.name(), note);
        return copyWith(allocation, AfterSalesState.COUNTER_OFFERED, note, returnCarrier, returnTracking,
                confirmDeadline, actual, Map.copyOf(counterAmounts));
    }

    /** 买家确认或拒绝商家的协商还价方案：接受则应用新金额进入 APPROVED/RETURN_REQUIRED，拒绝则进入 REJECTED 申诉窗。 */
    public AfterSalesCase confirmCounter(boolean accept, RefundBudget.Allocation updatedAllocation, String note,
            Instant nextDeadline, TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.COUNTER_OFFERED, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        require(!counterLineAmountsCents.isEmpty(), AfterSalesErrorCode.INVALID_COUNTER_OFFER);
        Checks.text(note, "REASON", 1000);
        if (accept) {
            Checks.notNull(updatedAllocation, "ALLOCATION");
            require(updatedAllocation.cents().equals(counterLineAmountsCents),
                    AfterSalesErrorCode.INVALID_COUNTER_OFFER);
            AfterSalesState target = typeEnum().isReturnRefund()
                    ? AfterSalesState.RETURN_REQUIRED
                    : AfterSalesState.APPROVED;
            TimelineEntry actual = entry == null
                    ? null
                    : new TimelineEntry(entry.occurredAt(), entry.actorId(), entry.actorRole(), entry.action(),
                            target.name(), note);
            if (target == AfterSalesState.RETURN_REQUIRED) {
                Instant returnDeadline = actual != null
                        ? actual.occurredAt().plus(Duration.ofDays(7))
                        : nextDeadline;
                return copyWith(updatedAllocation, target, note, null, null, returnDeadline, actual, Map.of());
            }
            return copyWith(updatedAllocation, target, note, returnCarrier, returnTracking, reviewDeadline, actual,
                    Map.of());
        }
        TimelineEntry actual = entry == null
                ? null
                : new TimelineEntry(entry.occurredAt(), entry.actorId(), entry.actorRole(), entry.action(),
                        AfterSalesState.REJECTED.name(), note);
        return copyWith(allocation, AfterSalesState.REJECTED, note, returnCarrier, returnTracking,
                Checks.notNull(nextDeadline, "APPEAL_DEADLINE"), actual, Map.of());
    }

    public AfterSalesCase dispute(String note) {
        return dispute(note, null);
    }

    public AfterSalesCase dispute(String note, TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.REJECTED, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        Checks.text(note, "DISPUTE_REASON", 1000);
        return copy(AfterSalesState.DISPUTED, note, returnCarrier, returnTracking, reviewDeadline, entry);
    }

    /** 商家超过 reviewDeadline 未初审，系统自动升级至平台仲裁（保留订单退款预算冻结）。 */
    public AfterSalesCase escalateReviewTimeout(String note, TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.APPLIED, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        Checks.text(note, "DISPUTE_REASON", 1000);
        return copy(AfterSalesState.DISPUTED, note, returnCarrier, returnTracking, reviewDeadline, entry);
    }

    public AfterSalesCase returnGoods(String carrier, String tracking) {
        return returnGoods(carrier, tracking, null);
    }

    public AfterSalesCase returnGoods(String carrier, String tracking, TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.RETURN_REQUIRED, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        if (entry != null) {
            require(!returnShipmentOverdue(entry.occurredAt()), AfterSalesErrorCode.RETURN_SHIPMENT_WINDOW_EXPIRED);
        }
        Checks.text(carrier, "CARRIER", 80);
        Checks.text(tracking, "TRACKING", 100);
        return copy(AfterSalesState.RETURN_IN_TRANSIT, decisionReason, carrier, tracking, reviewDeadline, entry);
    }

    public AfterSalesCase inspectReturn(String note) {
        return inspectReturn(true, note, reviewDeadline, null);
    }

    public AfterSalesCase inspectReturn(String note, TimelineEntry entry) {
        return inspectReturn(true, note, reviewDeadline, entry);
    }

    public AfterSalesCase inspectReturn(boolean approved, String note, Instant appealDeadline, TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.RETURN_IN_TRANSIT, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        Checks.text(note, "INSPECTION", 1000);
        AfterSalesState target = approved ? AfterSalesState.APPROVED : AfterSalesState.REJECTED;
        TimelineEntry actual = entry == null
                ? null
                : new TimelineEntry(entry.occurredAt(), entry.actorId(), entry.actorRole(), entry.action(),
                        target.name(), note);
        Instant nextDeadline = approved ? reviewDeadline : Checks.notNull(appealDeadline, "APPEAL_DEADLINE");
        return copy(target, note, returnCarrier, returnTracking, nextDeadline, actual);
    }

    public AfterSalesCase refundRequested() {
        return refundRequested(null);
    }

    public AfterSalesCase refundRequested(TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.APPROVED, AfterSalesErrorCode.AFTERSALES_NOT_APPROVED);
        return copy(AfterSalesState.REFUNDING, decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }

    public AfterSalesCase withSettledUnshipped(Map<String, Integer> creditedUnshipped) {
        require(stateEnum() == AfterSalesState.REFUNDED, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        return new AfterSalesCase(id, version, ownerId, merchantId, orderId, type, allocation, reason, evidenceIds,
                state, decisionReason, returnCarrier, returnTracking, createdAt, reviewDeadline, timeline,
                refundTarget, creditedUnshipped, resolutionMode, counterLineAmountsCents, assetClaims);
    }

    public AfterSalesCase refunded() {
        return refunded(null);
    }

    public AfterSalesCase refunded(TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.REFUNDING, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        return copy(AfterSalesState.REFUNDED, decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }

    public AfterSalesCase cancelRefund(TimelineEntry entry) {
        require(stateEnum() == AfterSalesState.REFUNDING, AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        return copy(AfterSalesState.CLOSED, decisionReason, returnCarrier, returnTracking, reviewDeadline, entry);
    }

    public AfterSalesCase withdraw() {
        return withdraw(null);
    }

    public AfterSalesCase withdraw(TimelineEntry entry) {
        require(stateEnum().isWithdrawable(), AfterSalesErrorCode.AFTERSALES_CANNOT_WITHDRAW);
        return copyWith(allocation, AfterSalesState.CLOSED, decisionReason, returnCarrier, returnTracking,
                reviewDeadline, entry, Map.of());
    }

    public boolean returnShipmentOverdue(Instant now) {
        if (stateEnum() != AfterSalesState.RETURN_REQUIRED || timeline.isEmpty()) {
            return false;
        }
        var decision = timeline.get(timeline.size() - 1);
        return AfterSalesState.RETURN_REQUIRED.name().equals(decision.targetState())
                && !now.isBefore(decision.occurredAt().plus(Duration.ofDays(7)));
    }

    public boolean reviewTimeoutExpired(Instant now) {
        return stateEnum() == AfterSalesState.APPLIED
                && reviewDeadline != null
                && !now.isBefore(reviewDeadline);
    }

    public boolean counterOfferTimeoutExpired(Instant now) {
        return stateEnum() == AfterSalesState.COUNTER_OFFERED
                && reviewDeadline != null
                && !now.isBefore(reviewDeadline);
    }

    public boolean windowExpired(Instant now) {
        return reviewTimeoutExpired(now)
                || counterOfferTimeoutExpired(now)
                || (stateEnum() == AfterSalesState.REJECTED
                        && reviewDeadline != null
                        && !now.isBefore(reviewDeadline))
                || returnShipmentOverdue(now);
    }
}
