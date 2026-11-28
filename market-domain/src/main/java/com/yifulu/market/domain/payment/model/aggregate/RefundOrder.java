package com.yifulu.market.domain.payment.model.aggregate;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.*;
import java.time.Instant;
/** 持久化退款意图；网络超时 UNKNOWN 不允许换单号重退。 */
@AggregateCode("RefundOrder")
public record RefundOrder(String id, long version, String ownerId, String merchantId, String orderId, String paymentId,
        String afterSalesId, long amountCents, String state, String providerRefundNo,
        Instant confirmedAt, String requestedBy, String authorizedBy, Instant authorizedAt,
        Instant providerRefundedAt) implements Aggregate {
    public RefundOrder {
        Checks.amount(amountCents);
        BusinessException.require(amountCents > 0, "INVALID_REFUND_AMOUNT");
        requestedBy = requestedBy == null ? "" : requestedBy.strip();
        if (!requestedBy.isEmpty()) {
            requestedBy = Checks.text(requestedBy, "REQUESTED_BY", 100);
        }
        authorizedBy = authorizedBy == null || authorizedBy.isBlank()
                ? null
                : Checks.text(authorizedBy, "APPROVER", 100);
        if (authorizedBy != null) {
            BusinessException.require(!ownerId.equals(authorizedBy), "MAKER_CHECKER_REQUIRED");
            BusinessException.require(requestedBy.isEmpty() || !requestedBy.equals(authorizedBy),
                    "MAKER_CHECKER_REQUIRED");
        }
    }
    public RefundOrder(String id, long version, String ownerId, String merchantId, String orderId, String paymentId,
            String afterSalesId, long amountCents, String state, String providerRefundNo,
            Instant confirmedAt, String requestedBy, String authorizedBy, Instant authorizedAt) {
        this(id, version, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents, state, providerRefundNo,
                confirmedAt, requestedBy, authorizedBy, authorizedAt, confirmedAt);
    }
    public static RefundOrder requested(String id, String ownerId, String merchantId, String orderId, String paymentId,
            String afterSalesId, long amountCents, String requestedBy) {
        String maker = Checks.text(requestedBy, "REQUESTED_BY", 100);
        return new RefundOrder(id, 0, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "REQUESTED", null, null, maker, null, null, null);
    }
    public RefundOrder authorize(String approverId, Instant now) {
        BusinessException.require(state.equals("REQUESTED"), "REFUND_NOT_REQUESTED");
        String checker = Checks.text(approverId, "APPROVER", 100);
        Checks.notNull(now, "AUTHORIZED_AT");
        BusinessException.require(!ownerId.equals(checker), "MAKER_CHECKER_REQUIRED");
        BusinessException.require(requestedBy.isEmpty() || !requestedBy.equals(checker), "MAKER_CHECKER_REQUIRED");
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "EXECUTING", providerRefundNo, confirmedAt, requestedBy, checker, now, providerRefundedAt);
    }
    public RefundOrder confirm(String ref, long amount, Instant now, String approverId) {
        return confirm(ref, amount, now, approverId, now);
    }
    public RefundOrder confirm(String ref, long amount, Instant now, String approverId, Instant occurredAt) {
        BusinessException.require(
                state.equals("REQUESTED") || state.equals("EXECUTING") || state.equals("UNKNOWN")
                        || state.equals("ABNORMAL"),
                "REFUND_ALREADY_CONFIRMED");
        String checker = Checks.text(approverId, "APPROVER", 100);
        Checks.notNull(now, "CONFIRMED_AT");
        Instant effectiveRefundedAt = occurredAt != null ? occurredAt : now;
        BusinessException.require(!ownerId.equals(checker), "MAKER_CHECKER_REQUIRED");
        BusinessException.require(requestedBy.isEmpty() || !requestedBy.equals(checker), "MAKER_CHECKER_REQUIRED");
        BusinessException.require(amount == amountCents, "REFUND_FACT_MISMATCH");
        String normalizedRef = Checks.text(ref, "REFUND_REFERENCE", 160);
        String nextAuthorizedBy = state.equals("REQUESTED") || authorizedBy == null ? checker : authorizedBy;
        Instant nextAuthorizedAt = state.equals("REQUESTED") || authorizedAt == null ? now : authorizedAt;
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "SUCCEEDED", normalizedRef, now, requestedBy, nextAuthorizedBy, nextAuthorizedAt, effectiveRefundedAt);
    }
    public RefundOrder confirm(String ref, long amount, Instant now) {
        return confirmChannel(ref, amount, now, now);
    }
    public RefundOrder confirmChannel(String ref, long amount, Instant now, Instant occurredAt) {
        BusinessException.require(!state.equals("REQUESTED"), "REFUND_APPROVAL_REQUIRED");
        BusinessException.require(
                state.equals("EXECUTING") || state.equals("UNKNOWN") || state.equals("ABNORMAL"),
                "REFUND_ALREADY_CONFIRMED");
        Checks.notNull(now, "CONFIRMED_AT");
        Instant effectiveRefundedAt = occurredAt != null ? occurredAt : now;
        BusinessException.require(amount == amountCents, "REFUND_FACT_MISMATCH");
        String normalizedRef = Checks.text(ref, "REFUND_REFERENCE", 160);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "SUCCEEDED", normalizedRef, now, requestedBy, authorizedBy, authorizedAt, effectiveRefundedAt);
    }
    public RefundOrder unknown() {
        BusinessException.require(state.equals("EXECUTING") || state.equals("UNKNOWN"), "REFUND_APPROVAL_REQUIRED");
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "UNKNOWN", providerRefundNo, confirmedAt, requestedBy, authorizedBy, authorizedAt, providerRefundedAt);
    }
    public RefundOrder abnormal() {
        BusinessException.require(
                state.equals("EXECUTING") || state.equals("UNKNOWN") || state.equals("ABNORMAL"),
                "REFUND_APPROVAL_REQUIRED");
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "ABNORMAL", providerRefundNo, confirmedAt, requestedBy, authorizedBy, authorizedAt, providerRefundedAt);
    }
}
