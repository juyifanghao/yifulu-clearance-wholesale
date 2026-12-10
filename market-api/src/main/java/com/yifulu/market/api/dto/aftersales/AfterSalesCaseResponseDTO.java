package com.yifulu.market.api.dto.aftersales;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;

public record AfterSalesCaseResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String type,
        AllocationResponseDTO allocation,
        String reason,
        List<String> evidenceIds,
        String state,
        String decisionReason,
        String returnCarrier,
        String returnTracking,
        Instant createdAt,
        Instant reviewDeadline,
        List<TimelineEntryResponseDTO> timeline) implements HttpData {}
