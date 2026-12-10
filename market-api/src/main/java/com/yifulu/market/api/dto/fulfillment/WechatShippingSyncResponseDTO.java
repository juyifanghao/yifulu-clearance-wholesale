package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record WechatShippingSyncResponseDTO(
        String id,
        long version,
        String buyerUserId,
        String merchantId,
        String orderId,
        String shipmentId,
        String paymentId,
        String transactionId,
        int logisticsType,
        String expressCompany,
        String trackingNo,
        String state,
        int attempts,
        String lastError,
        String providerTraceId,
        Instant nextAttemptAt,
        Instant syncedAt,
        Instant updatedAt) implements HttpData {}
