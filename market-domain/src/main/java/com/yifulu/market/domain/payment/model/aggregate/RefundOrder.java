package com.yifulu.market.domain.payment.model.aggregate;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.RefundOrderState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
/** 持久化退款意图；网络超时 UNKNOWN 不允许换单号重退。 */
@AggregateCode("RefundOrder")
public record RefundOrder(String id, long version, String ownerId, String merchantId, String orderId, String paymentId,
        String afterSalesId, long amountCents, String state, String providerRefundNo,
        Instant confirmedAt, String requestedBy, String authorizedBy, Instant authorizedAt,
        Instant providerRefundedAt, String settlementChannel, String providerStatus) implements Aggregate {
    /** 微信退款滞留 UNKNOWN 超过该对账保护窗后，允许独立财务凭线下回单人工收口。 */
    public static final Duration DEFAULT_UNKNOWN_OFFLINE_RESOLVE_AFTER = Duration.ofHours(24);
    public RefundOrder {
        Checks.amount(amountCents);
        BusinessException.require(amountCents > 0, PaymentErrorCode.INVALID_REFUND_AMOUNT);
        state = RefundOrderState.parse(state).name();
        requestedBy = requestedBy == null ? "" : requestedBy.strip();
        if (!requestedBy.isEmpty()) {
            requestedBy = Checks.text(requestedBy, "REQUESTED_BY", 100);
        }
        authorizedBy = authorizedBy == null || authorizedBy.isBlank()
                ? null
                : Checks.text(authorizedBy, "APPROVER", 100);
        if (authorizedBy != null) {
            BusinessException.require(!ownerId.equals(authorizedBy), CommonErrorCode.MAKER_CHECKER_REQUIRED);
            BusinessException.require(requestedBy.isEmpty() || !requestedBy.equals(authorizedBy),
                    CommonErrorCode.MAKER_CHECKER_REQUIRED);
        }
        settlementChannel = settlementChannel == null ? "" : settlementChannel.strip().toUpperCase(Locale.ROOT);
        if (!settlementChannel.isEmpty()) {
            settlementChannel = PaymentChannel.parse(settlementChannel).name();
        }
        providerStatus = providerStatus == null ? "" : providerStatus.strip().toUpperCase(Locale.ROOT);
    }
    public RefundOrderState stateEnum() {
        return RefundOrderState.parse(state);
    }
    public PaymentChannel settlementChannelEnum() {
        return PaymentChannel.fromNullable(settlementChannel);
    }
    public boolean isRequested() {
        return stateEnum().isRequested();
    }
    public boolean isExecuting() {
        return stateEnum().isExecuting();
    }
    public boolean isUnknown() {
        return stateEnum().isUnknown();
    }
    public boolean isAbnormal() {
        return stateEnum().isAbnormal();
    }
    public boolean isSucceeded() {
        return stateEnum().isSucceeded();
    }
    public boolean isCancelled() {
        return stateEnum().isCancelled();
    }
    public boolean isTerminal() {
        return stateEnum().isTerminal();
    }
    public boolean isActive() {
        return stateEnum().isActive();
    }
    /** 判断 UNKNOWN 退款单是否已超过自动查单对账保护窗，可交独立财务线下收口。 */
    public boolean isStaleUnknown(Instant now, Duration staleWindow) {
        Checks.notNull(now, "NOW");
        Checks.notNull(staleWindow, "STALE_WINDOW");
        return isUnknown()
                && authorizedAt != null
                && !now.isBefore(authorizedAt.plus(staleWindow));
    }
    /** 仅允许 ABNORMAL 或已过保护窗的滞留 UNKNOWN 退款单走线下收口通道。 */
    public boolean isEligibleForOfflineResolution(Instant now, Duration unknownStaleWindow) {
        return isAbnormal() || isStaleUnknown(now, unknownStaleWindow);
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
                RefundOrderState.REQUESTED.name(), null, null, maker, null, null, null, "", "");
    }
    public RefundOrder authorize(String approverId, Instant now) {
        BusinessException.require(isRequested(), PaymentErrorCode.REFUND_NOT_REQUESTED);
        String checker = Checks.text(approverId, "APPROVER", 100);
        Checks.notNull(now, "AUTHORIZED_AT");
        BusinessException.require(!ownerId.equals(checker), CommonErrorCode.MAKER_CHECKER_REQUIRED);
        BusinessException.require(requestedBy.isEmpty() || !requestedBy.equals(checker),
                CommonErrorCode.MAKER_CHECKER_REQUIRED);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                RefundOrderState.EXECUTING.name(), providerRefundNo, confirmedAt, requestedBy, checker, now,
                providerRefundedAt, settlementChannel, providerStatus);
    }
    public RefundOrder confirm(String ref, long amount, Instant now, String approverId) {
        return confirm(ref, amount, now, approverId, now, settlementChannel);
    }
    public RefundOrder confirm(String ref, long amount, Instant now, String approverId, Instant occurredAt) {
        return confirm(ref, amount, now, approverId, occurredAt, settlementChannel);
    }
    public RefundOrder confirm(String ref, long amount, Instant now, String approverId, Instant occurredAt,
            String resolvedSettlementChannel) {
        BusinessException.require(stateEnum().isConfirmableManually(), PaymentErrorCode.REFUND_ALREADY_CONFIRMED);
        String checker = Checks.text(approverId, "APPROVER", 100);
        Checks.notNull(now, "CONFIRMED_AT");
        Instant effectiveRefundedAt = occurredAt != null ? occurredAt : now;
        BusinessException.require(!ownerId.equals(checker), CommonErrorCode.MAKER_CHECKER_REQUIRED);
        BusinessException.require(requestedBy.isEmpty() || !requestedBy.equals(checker),
                CommonErrorCode.MAKER_CHECKER_REQUIRED);
        BusinessException.require(amount == amountCents, PaymentErrorCode.REFUND_FACT_MISMATCH);
        String normalizedRef = Checks.text(ref, "REFUND_REFERENCE", 160);
        String nextAuthorizedBy = isRequested() || authorizedBy == null ? checker : authorizedBy;
        Instant nextAuthorizedAt = isRequested() || authorizedAt == null ? now : authorizedAt;
        String nextChannel = resolvedSettlementChannel == null || resolvedSettlementChannel.isBlank()
                ? settlementChannel
                : resolvedSettlementChannel.strip().toUpperCase(Locale.ROOT);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                RefundOrderState.SUCCEEDED.name(), normalizedRef, now, requestedBy, nextAuthorizedBy, nextAuthorizedAt,
                effectiveRefundedAt, nextChannel, "SUCCESS");
    }
    public RefundOrder confirm(String ref, long amount, Instant now) {
        return confirmChannel(ref, amount, now, now);
    }
    public RefundOrder confirmChannel(String ref, long amount, Instant now, Instant occurredAt) {
        BusinessException.require(!isRequested(), PaymentErrorCode.REFUND_APPROVAL_REQUIRED);
        BusinessException.require(stateEnum().isConfirmableByChannel(), PaymentErrorCode.REFUND_ALREADY_CONFIRMED);
        Checks.notNull(now, "CONFIRMED_AT");
        Instant effectiveRefundedAt = occurredAt != null ? occurredAt : now;
        BusinessException.require(amount == amountCents, PaymentErrorCode.REFUND_FACT_MISMATCH);
        String normalizedRef = Checks.text(ref, "REFUND_REFERENCE", 160);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                RefundOrderState.SUCCEEDED.name(), normalizedRef, now, requestedBy, authorizedBy, authorizedAt,
                effectiveRefundedAt, settlementChannel, "SUCCESS");
    }
    public RefundOrder unknown() {
        BusinessException.require(stateEnum().isInFlight(), PaymentErrorCode.REFUND_APPROVAL_REQUIRED);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                RefundOrderState.UNKNOWN.name(), providerRefundNo, confirmedAt, requestedBy, authorizedBy, authorizedAt,
                providerRefundedAt, settlementChannel, "UNKNOWN");
    }
    public RefundOrder abnormal() {
        return abnormal("ABNORMAL");
    }
    public RefundOrder abnormal(String nextProviderStatus) {
        BusinessException.require(stateEnum().isConfirmableByChannel(), PaymentErrorCode.REFUND_APPROVAL_REQUIRED);
        String resolvedStatus = nextProviderStatus == null || nextProviderStatus.isBlank()
                ? "ABNORMAL"
                : nextProviderStatus.strip().toUpperCase(Locale.ROOT);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                RefundOrderState.ABNORMAL.name(), providerRefundNo, confirmedAt, requestedBy, authorizedBy,
                authorizedAt, providerRefundedAt, settlementChannel, resolvedStatus);
    }
    public boolean cancellable() {
        return isRequested() || (isAbnormal() && providerStatus.equals("CLOSED"));
    }
    public RefundOrder cancel(String operatorId, Instant now) {
        BusinessException.require(!isSucceeded(), PaymentErrorCode.REFUND_ALREADY_CONFIRMED);
        BusinessException.require(cancellable(), PaymentErrorCode.REFUND_CANCEL_STATE_CONFLICT);
        String checker = Checks.text(operatorId, "APPROVER", 100);
        Checks.notNull(now, "CONFIRMED_AT");
        BusinessException.require(!ownerId.equals(checker), CommonErrorCode.MAKER_CHECKER_REQUIRED);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                RefundOrderState.CANCELLED.name(), providerRefundNo, confirmedAt, requestedBy, authorizedBy,
                authorizedAt, providerRefundedAt, settlementChannel, providerStatus);
    }
}
