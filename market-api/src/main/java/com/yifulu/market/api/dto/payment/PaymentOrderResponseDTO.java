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
        Instant prepayRequestedAt) implements HttpData {}
