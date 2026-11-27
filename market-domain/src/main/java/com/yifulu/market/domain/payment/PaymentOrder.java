package com.yifulu.market.domain.payment;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;
/** 业务支付事实；外部交易号用 (channel,payeeRef,providerTradeNo) 唯一认领。 */
public record PaymentOrder(String id, long version, String ownerId, String merchantId, String orderId, String channel,
        String payeeRef, long amountCents, String state, String providerTradeNo, Instant paidAt,
        long refundedCents, Instant voucherDeadlineAt, Instant verificationDeadlineAt,
        Instant prepayRequestedAt) implements Aggregate {
    public PaymentOrder {
        Checks.amount(amountCents);
        Checks.amount(refundedCents);
        require(amountCents > 0 && refundedCents <= amountCents, "PAYMENT_AMOUNT_INVALID");
    }
    public PaymentOrder(String id, long version, String ownerId, String merchantId, String orderId, String channel,
            String payeeRef, long amountCents, String state, String providerTradeNo, Instant paidAt,
            long refundedCents) {
        this(id, version, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state, providerTradeNo, paidAt,
                refundedCents, null, null, null);
    }
    public PaymentOrder markVoucherSubmitted(Instant deadline) {
        require(channel.equals("BANK") && state.equals("PENDING"), "BANK_PAYMENT_NOT_PENDING");
        Checks.notNull(deadline, "VERIFICATION_DEADLINE");
        if (verificationDeadlineAt != null)
            return this;
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents, voucherDeadlineAt, deadline, prepayRequestedAt);
    }
    public PaymentOrder markPrepayRequested(Instant requestedAt) {
        require(channel.equals("WECHAT") && state.equals("PENDING"), "NOT_WECHAT_PAYMENT");
        Checks.notNull(requestedAt, "PREPAY_REQUESTED_AT");
        Instant effective = prepayRequestedAt != null && prepayRequestedAt.isAfter(requestedAt)
                ? prepayRequestedAt
                : requestedAt;
        if (Objects.equals(prepayRequestedAt, effective))
            return this;
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents, voucherDeadlineAt, verificationDeadlineAt, effective);
    }
    public PaymentOrder confirm(long amount, String payee, String external, Instant time) {
        require(amount == amountCents && payeeRef.equals(payee), "PAYMENT_FACT_MISMATCH");
        Checks.text(external, "PROVIDER_TRADE_NO", 160);
        require(!state.equals("SUCCEEDED"), "PAYMENT_ALREADY_CONFIRMED");
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents,
                "SUCCEEDED", external, time, refundedCents, voucherDeadlineAt, verificationDeadlineAt,
                prepayRequestedAt);
    }
    public PaymentOrder close() {
        require(state.equals("PENDING"), "PAYMENT_NOT_PENDING");
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, "CLOSED",
                providerTradeNo, paidAt, refundedCents, voucherDeadlineAt, verificationDeadlineAt, prepayRequestedAt);
    }
    public PaymentOrder refund(long amount) {
        require(state.equals("SUCCEEDED"), "PAYMENT_NOT_CONFIRMED");
        require(amount > 0 && amount <= amountCents - refundedCents, "REFUND_AMOUNT_EXCEEDED");
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents + amount, voucherDeadlineAt, verificationDeadlineAt,
                prepayRequestedAt);
    }
}
