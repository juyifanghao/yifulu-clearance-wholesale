package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

public record WholesaleOfferResponseDTO(
        String id,
        long version,
        String merchantId,
        String spuId,
        String skuCode,
        String title,
        String category,
        String unit,
        int minOrderQty,
        int purchaseStep,
        List<TierResponseDTO> tiers,
        String mixedGroupId,
        Set<String> deliveryMethods,
        long deliveryFeeCents,
        String description,
        List<String> images,
        Map<String, String> specs,
        String fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents,
        String state,
        String reviewReason,
        Instant publishedAt,
        String stockId,
        String baseUnit,
        int unitsPerPackage,
        Long sampleUnitPriceCents,
        Integer maxSampleQty) implements HttpData {}
