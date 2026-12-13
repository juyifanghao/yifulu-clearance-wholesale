package com.yifulu.market.api.dto.aftersales;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;
import java.util.Map;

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
        List<TimelineEntryResponseDTO> timeline,
        String resolutionMode,
        Map<String, Long> counterLineAmountsCents,
        List<DamagedAssetClaimDTO> assetClaims) implements HttpData {}
