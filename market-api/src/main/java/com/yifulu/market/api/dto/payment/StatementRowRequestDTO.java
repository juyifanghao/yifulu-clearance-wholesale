package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.PositiveOrZero;
import java.time.Instant;

public record StatementRowRequestDTO(
        String providerTradeNo,
        @PositiveOrZero long paidCents,
        @PositiveOrZero long refundedCents,
        String entryType,
        String channel,
        String payeeRef,
        String providerRefundNo,
        Instant occurredAt) {
    public StatementRowRequestDTO(String providerTradeNo, long paidCents, long refundedCents) {
        this(providerTradeNo, paidCents, refundedCents, null, null, null, null, null);
    }
}
