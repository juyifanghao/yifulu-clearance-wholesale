package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record PaymentOrderResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String channel,
        String payeeRef,
        long amountCents,
        String state,
        String providerTradeNo,
        Instant paidAt,
        long refundedCents,
        Instant voucherDeadlineAt,
        Instant verificationDeadlineAt,
        Instant prepayRequestedAt,
        String claimMakerBy,
        String claimMakerRef,
        Instant claimMakerReceivedAt) implements HttpData {
    public PaymentOrderResponseDTO(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String orderId,
            String channel,
            String payeeRef,
            long amountCents,
            String state,
            String providerTradeNo,
            Instant paidAt,
            long refundedCents,
            Instant voucherDeadlineAt,
            Instant verificationDeadlineAt,
            Instant prepayRequestedAt) {
        this(id, version, ownerId, merchantId, orderId, channel, payeeRef, amountCents, state, providerTradeNo, paidAt,
                refundedCents, voucherDeadlineAt, verificationDeadlineAt, prepayRequestedAt, null, null, null);
    }
}
