package com.yifulu.market.domain.payment.model.aggregate;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.Locale;
import java.util.Set;
/** 持久化退款意图；网络超时 UNKNOWN 不允许换单号重退。 */
@AggregateCode("RefundOrder")
public record RefundOrder(String id, long version, String ownerId, String merchantId, String orderId, String paymentId,
        String afterSalesId, long amountCents, String state, String providerRefundNo,
        Instant confirmedAt, String requestedBy, String authorizedBy, Instant authorizedAt,
        Instant providerRefundedAt, String settlementChannel, String providerStatus) implements Aggregate {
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
        settlementChannel = settlementChannel == null ? "" : settlementChannel.strip().toUpperCase(Locale.ROOT);
        if (!settlementChannel.isEmpty()) {
            BusinessException.require(Set.of("WECHAT", "BANK", "TEST").contains(settlementChannel),
                    "INVALID_PAYMENT_CHANNEL");
        }
        providerStatus = providerStatus == null ? "" : providerStatus.strip().toUpperCase(Locale.ROOT);
    }
    public RefundOrder(String id, long version, String ownerId, String merchantId, String orderId, String paymentId,
            String afterSalesId, long amountCents, String state, String providerRefundNo,
            Instant confirmedAt, String requestedBy, String authorizedBy, Instant authorizedAt,
            Instant providerRefundedAt) {
        this(id, version, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents, state, providerRefundNo,
                confirmedAt, requestedBy, authorizedBy, authorizedAt, providerRefundedAt, "", "");
    }
    public RefundOrder(String id, long version, String ownerId, String merchantId, String orderId, String paymentId,
            String afterSalesId, long amountCents, String state, String providerRefundNo,
            Instant confirmedAt, String requestedBy, String authorizedBy, Instant authorizedAt) {
        this(id, version, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents, state, providerRefundNo,
                confirmedAt, requestedBy, authorizedBy, authorizedAt, confirmedAt, "", "");
    }
    public String effectiveChannel(String parentPaymentChannel) {
        return !settlementChannel.isEmpty() ? settlementChannel : parentPaymentChannel;
    }
    public static RefundOrder requested(String id, String ownerId, String merchantId, String orderId, String paymentId,
            String afterSalesId, long amountCents, String requestedBy) {
        String maker = Checks.text(requestedBy, "REQUESTED_BY", 100);
        return new RefundOrder(id, 0, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "REQUESTED", null, null, maker, null, null, null, "", "");
    }
    public RefundOrder authorize(String approverId, Instant now) {
        BusinessException.require(state.equals("REQUESTED"), "REFUND_NOT_REQUESTED");
        String checker = Checks.text(approverId, "APPROVER", 100);
        Checks.notNull(now, "AUTHORIZED_AT");
        BusinessException.require(!ownerId.equals(checker), "MAKER_CHECKER_REQUIRED");
        BusinessException.require(requestedBy.isEmpty() || !requestedBy.equals(checker), "MAKER_CHECKER_REQUIRED");
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "EXECUTING", providerRefundNo, confirmedAt, requestedBy, checker, now, providerRefundedAt,
                settlementChannel, providerStatus);
    }
    public RefundOrder confirm(String ref, long amount, Instant now, String approverId) {
        return confirm(ref, amount, now, approverId, now, settlementChannel);
    }
    public RefundOrder confirm(String ref, long amount, Instant now, String approverId, Instant occurredAt) {
        return confirm(ref, amount, now, approverId, occurredAt, settlementChannel);
    }
    public RefundOrder confirm(String ref, long amount, Instant now, String approverId, Instant occurredAt,
            String resolvedSettlementChannel) {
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
        String nextChannel = resolvedSettlementChannel == null || resolvedSettlementChannel.isBlank()
                ? settlementChannel
                : resolvedSettlementChannel.strip().toUpperCase(Locale.ROOT);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "SUCCEEDED", normalizedRef, now, requestedBy, nextAuthorizedBy, nextAuthorizedAt, effectiveRefundedAt,
                nextChannel, "SUCCESS");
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
                "SUCCEEDED", normalizedRef, now, requestedBy, authorizedBy, authorizedAt, effectiveRefundedAt,
                settlementChannel, "SUCCESS");
    }
    public RefundOrder unknown() {
        BusinessException.require(state.equals("EXECUTING") || state.equals("UNKNOWN"), "REFUND_APPROVAL_REQUIRED");
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "UNKNOWN", providerRefundNo, confirmedAt, requestedBy, authorizedBy, authorizedAt, providerRefundedAt,
                settlementChannel, "UNKNOWN");
    }
    public RefundOrder abnormal() {
        return abnormal("ABNORMAL");
    }
    public RefundOrder abnormal(String nextProviderStatus) {
        BusinessException.require(
                state.equals("EXECUTING") || state.equals("UNKNOWN") || state.equals("ABNORMAL"),
                "REFUND_APPROVAL_REQUIRED");
        String resolvedStatus = nextProviderStatus == null || nextProviderStatus.isBlank()
                ? "ABNORMAL"
                : nextProviderStatus.strip().toUpperCase(Locale.ROOT);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "ABNORMAL", providerRefundNo, confirmedAt, requestedBy, authorizedBy, authorizedAt, providerRefundedAt,
                settlementChannel, resolvedStatus);
    }
    public boolean cancellable() {
        return state.equals("REQUESTED") || (state.equals("ABNORMAL") && providerStatus.equals("CLOSED"));
    }
    public RefundOrder cancel(String operatorId, Instant now) {
        BusinessException.require(!state.equals("SUCCEEDED"), "REFUND_ALREADY_CONFIRMED");
        BusinessException.require(cancellable(), "REFUND_CANCEL_STATE_CONFLICT");
        String checker = Checks.text(operatorId, "APPROVER", 100);
        Checks.notNull(now, "CONFIRMED_AT");
        BusinessException.require(!ownerId.equals(checker), "MAKER_CHECKER_REQUIRED");
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "CANCELLED", providerRefundNo, confirmedAt, requestedBy, authorizedBy, authorizedAt, providerRefundedAt,
                settlementChannel, providerStatus);
    }
}
