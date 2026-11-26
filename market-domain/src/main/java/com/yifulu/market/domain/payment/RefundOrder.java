package com.yifulu.market.domain.payment;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.time.Instant;
/** 持久化退款意图；网络超时 UNKNOWN 不允许换单号重退。 */
public record RefundOrder(String id, long version, String ownerId, String merchantId, String orderId, String paymentId,
        String afterSalesId, long amountCents, String state, String providerRefundNo,
        Instant confirmedAt) implements Aggregate {
    public RefundOrder {
        Checks.amount(amountCents);
        BusinessException.require(amountCents > 0, "INVALID_REFUND_AMOUNT");
    }
    public RefundOrder authorize() {
        BusinessException.require(state.equals("REQUESTED"), "REFUND_NOT_REQUESTED");
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "EXECUTING", providerRefundNo, confirmedAt);
    }
    public RefundOrder confirm(String ref, long amount, Instant now) {
        BusinessException.require(
                state.equals("REQUESTED") || state.equals("EXECUTING") || state.equals("UNKNOWN"),
                "REFUND_ALREADY_CONFIRMED");
        BusinessException.require(amount == amountCents, "REFUND_FACT_MISMATCH");
        Checks.text(ref, "REFUND_REFERENCE", 160);
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "SUCCEEDED", ref, now);
    }
    public RefundOrder unknown() {
        return new RefundOrder(id, version + 1, ownerId, merchantId, orderId, paymentId, afterSalesId, amountCents,
                "UNKNOWN", providerRefundNo, confirmedAt);
    }
}
