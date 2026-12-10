package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record RefundOrderResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String paymentId,
        String afterSalesId,
        long amountCents,
        String state,
        String providerRefundNo,
        Instant confirmedAt,
        String requestedBy,
        String authorizedBy,
        Instant authorizedAt,
        Instant providerRefundedAt,
        String settlementChannel,
        String providerStatus) implements HttpData {}
