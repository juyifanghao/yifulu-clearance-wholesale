package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record QuotationResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String lotId,
        long lotVersion,
        String saleMode,
        int quantity,
        long goodsTotalCents,
        String message,
        String state,
        Instant expiresAt,
        String orderId,
        Instant createdAt) implements HttpData {}
