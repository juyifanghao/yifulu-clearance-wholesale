package com.yifulu.market.api.dto.trade;

public record LinePricingResponseDTO(
        String lineId,
        String listingId,
        String scene,
        String ruleCode,
        int quantity,
        int minOrderQty,
        int purchaseStep,
        int matchedTierThreshold,
        long unitPriceCents,
        long goodsCents,
        String mixedGroupId,
        boolean waiveSkuMinimum,
        String explanation) {}
