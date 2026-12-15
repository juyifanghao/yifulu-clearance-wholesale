package com.yifulu.market.domain.payment.model.aggregate;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentChannel;
import com.yifulu.market.domain.payment.model.valobj.PaymentOrderState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;
/** 业务支付事实；外部交易号用 (channel,payeeRef,providerTradeNo) 唯一认领。 */
@AggregateCode("PaymentOrder")
public record PaymentOrder(String id, long version, String ownerId, String merchantId, String orderId, String channel,
        String payeeRef, long amountCents, String state, String providerTradeNo, Instant paidAt,
        long refundedCents, Instant voucherDeadlineAt, Instant verificationDeadlineAt,
        Instant prepayRequestedAt, String payerOpenId,
        String claimMakerBy, String claimMakerRef, Instant claimMakerReceivedAt) implements Aggregate {
    public PaymentOrder {
        Checks.amount(amountCents);
        Checks.amount(refundedCents);
        require(amountCents > 0 && refundedCents <= amountCents, PaymentErrorCode.PAYMENT_AMOUNT_INVALID);
        channel = PaymentChannel.parse(channel).name();
        state = PaymentOrderState.parse(state).name();
        payerOpenId = payerOpenId == null ? "" : payerOpenId.strip();
        if (claimMakerBy != null && claimMakerBy.isBlank()) {
            claimMakerBy = null;
        }
        if (claimMakerRef != null && claimMakerRef.isBlank()) {
            claimMakerRef = null;
        }
    }
    public PaymentChannel channelEnum() {
        return PaymentChannel.parse(channel);
    }
    public PaymentOrderState stateEnum() {
        return PaymentOrderState.parse(state);
    }
    public boolean isPending() {
        return stateEnum().isPending();
    }
    public boolean isPaid() {
        return stateEnum().isPaid();
    }
    public boolean isClosed() {
        return stateEnum().isClosed();
    }
    public boolean isWechat() {
        return channelEnum().isWechat();
    }
    public boolean isBank() {
        return channelEnum().isBank();
    }
    public boolean isTest() {
        return channelEnum().isTest();
    }
    public PaymentOrder(String id, long version, String ownerId, String merchantId, String orderId, String channel,
            String payeeRef, long amountCents, String state, String providerTradeNo, Instant paidAt,
            long refundedCents, Instant voucherDeadlineAt, Instant verificationDeadlineAt,
            Instant prepayRequestedAt, String payerOpenId) {
        this(id, version, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state, providerTradeNo, paidAt,
                refundedCents, voucherDeadlineAt, verificationDeadlineAt, prepayRequestedAt, payerOpenId,
                null, null, null);
    }
    public PaymentOrder(String id, long version, String ownerId, String merchantId, String orderId, String channel,
            String payeeRef, long amountCents, String state, String providerTradeNo, Instant paidAt,
            long refundedCents, Instant voucherDeadlineAt, Instant verificationDeadlineAt,
            Instant prepayRequestedAt) {
        this(id, version, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state, providerTradeNo, paidAt,
                refundedCents, voucherDeadlineAt, verificationDeadlineAt, prepayRequestedAt, "", null, null, null);
    }
    public PaymentOrder(String id, long version, String ownerId, String merchantId, String orderId, String channel,
            String payeeRef, long amountCents, String state, String providerTradeNo, Instant paidAt,
            long refundedCents) {
        this(id, version, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state, providerTradeNo, paidAt,
                refundedCents, null, null, null, "", null, null, null);
    }
    public PaymentOrder markVoucherSubmitted(Instant deadline) {
        require(isBank() && isPending(), PaymentErrorCode.BANK_PAYMENT_NOT_PENDING);
        Checks.notNull(deadline, "VERIFICATION_DEADLINE");
        if (verificationDeadlineAt != null)
            return this;
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents, voucherDeadlineAt, deadline, prepayRequestedAt, payerOpenId,
                claimMakerBy, claimMakerRef, claimMakerReceivedAt);
    }
    public PaymentOrder markPrepayRequested(Instant requestedAt) {
        return markPrepayRequested(requestedAt, payerOpenId);
    }
    public PaymentOrder markPrepayRequested(Instant requestedAt, String openId) {
        require(isWechat() && isPending(), PaymentErrorCode.NOT_WECHAT_PAYMENT);
        Checks.notNull(requestedAt, "PREPAY_REQUESTED_AT");
        Instant effective = prepayRequestedAt != null && prepayRequestedAt.isAfter(requestedAt)
                ? prepayRequestedAt
                : requestedAt;
        String resolvedOpenId = (openId != null && !openId.isBlank()) ? openId.strip() : payerOpenId;
        if (Objects.equals(prepayRequestedAt, effective) && Objects.equals(payerOpenId, resolvedOpenId))
            return this;
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents, voucherDeadlineAt, verificationDeadlineAt, effective,
                resolvedOpenId, claimMakerBy, claimMakerRef, claimMakerReceivedAt);
    }
    public PaymentOrder withPayerOpenId(String openId) {
        String resolvedOpenId = openId == null ? "" : openId.strip();
        if (resolvedOpenId.isEmpty() || Objects.equals(payerOpenId, resolvedOpenId))
            return this;
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents, voucherDeadlineAt, verificationDeadlineAt, prepayRequestedAt,
                resolvedOpenId, claimMakerBy, claimMakerRef, claimMakerReceivedAt);
    }
    public PaymentOrder switchClosedChannelToBank() {
        require(isClosed() && paidAt == null && refundedCents == 0, PaymentErrorCode.NOT_BANK_PAYMENT);
        if (isBank())
            return this;
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, PaymentChannel.BANK.name(), payeeRef,
                amountCents, PaymentOrderState.CLOSED.name(), null, null, 0, voucherDeadlineAt, verificationDeadlineAt,
                prepayRequestedAt, payerOpenId, claimMakerBy, claimMakerRef, claimMakerReceivedAt);
    }
    public PaymentOrder recordClaimMaker(String makerUserId, String bankRef, Instant receivedAt) {
        require(isBank() && stateEnum().acceptsConfirmation(), PaymentErrorCode.PAYMENT_ALREADY_CONFIRMED);
        String normalizedMaker = Checks.text(makerUserId, "CLAIM_MAKER_BY", 80);
        require(!ownerId.equals(normalizedMaker), CommonErrorCode.MAKER_CHECKER_REQUIRED);
        String normalizedRef = Checks.text(bankRef, "BANK_REFERENCE", 160);
        Checks.notNull(receivedAt, "RECEIVED_AT");
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents, voucherDeadlineAt, verificationDeadlineAt, prepayRequestedAt,
                payerOpenId, normalizedMaker, normalizedRef, receivedAt);
    }
    public PaymentOrder confirm(long amount, String payee, String external, Instant time) {
        require(amount == amountCents && payeeRef.equals(payee), PaymentErrorCode.PAYMENT_FACT_MISMATCH);
        String normalizedExt = Checks.text(external, "PROVIDER_TRADE_NO", 160);
        require(stateEnum().acceptsConfirmation(), PaymentErrorCode.PAYMENT_ALREADY_CONFIRMED);
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents,
                PaymentOrderState.SUCCEEDED.name(), normalizedExt, time, refundedCents, voucherDeadlineAt,
                verificationDeadlineAt, prepayRequestedAt, payerOpenId,
                claimMakerBy, claimMakerRef, claimMakerReceivedAt);
    }
    public PaymentOrder close() {
        require(isPending(), PaymentErrorCode.PAYMENT_NOT_PENDING);
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents,
                PaymentOrderState.CLOSED.name(), providerTradeNo, paidAt, refundedCents, voucherDeadlineAt,
                verificationDeadlineAt, prepayRequestedAt, payerOpenId,
                claimMakerBy, claimMakerRef, claimMakerReceivedAt);
    }
    public PaymentOrder refund(long amount) {
        require(isPaid(), PaymentErrorCode.PAYMENT_NOT_CONFIRMED);
        require(amount > 0 && amount <= amountCents - refundedCents, SharedDomainErrorCode.REFUND_AMOUNT_EXCEEDED);
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents + amount, voucherDeadlineAt, verificationDeadlineAt,
                prepayRequestedAt, payerOpenId, claimMakerBy, claimMakerRef, claimMakerReceivedAt);
    }
}
