package com.yifulu.market.api.dto.payment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

public record ReconciliationResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        Instant createdAt,
        String sourceReference,
        List<String> mismatches,
        int comparedRows,
        Instant periodStart,
        Instant periodEnd,
        String channel,
        String payeeRef,
        int comparedPayments,
        int comparedRefunds,
        String status) implements HttpData {}
