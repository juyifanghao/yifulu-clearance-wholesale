package com.yifulu.market.domain.payment;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
/** 业务支付事实；外部交易号用 (channel,payeeRef,providerTradeNo) 唯一认领。 */
public record PaymentOrder(String id, long version, String ownerId, String merchantId, String orderId, String channel,
        String payeeRef, long amountCents, String state, String providerTradeNo, Instant paidAt,
        long refundedCents) implements Aggregate {
    public PaymentOrder {
        Checks.amount(amountCents);
        Checks.amount(refundedCents);
        require(amountCents > 0 && refundedCents <= amountCents, "PAYMENT_AMOUNT_INVALID");
    }
    public PaymentOrder confirm(long amount, String payee, String external, Instant time) {
        require(amount == amountCents && payeeRef.equals(payee), "PAYMENT_FACT_MISMATCH");
        Checks.text(external, "PROVIDER_TRADE_NO", 160);
        require(!state.equals("SUCCEEDED"), "PAYMENT_ALREADY_CONFIRMED");
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents,
                "SUCCEEDED", external, time, refundedCents);
    }
    public PaymentOrder close() {
        require(state.equals("PENDING"), "PAYMENT_NOT_PENDING");
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, "CLOSED",
                providerTradeNo, paidAt, refundedCents);
    }
    public PaymentOrder refund(long amount) {
        require(state.equals("SUCCEEDED"), "PAYMENT_NOT_CONFIRMED");
        require(amount > 0 && amount <= amountCents - refundedCents, "REFUND_AMOUNT_EXCEEDED");
        return new PaymentOrder(id, version + 1, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state,
                providerTradeNo, paidAt, refundedCents + amount);
    }
}
