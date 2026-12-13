package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.List;
import java.util.Set;

public record ClearanceLotResponseDTO(
        String id,
        long version,
        String merchantId,
        String title,
        String category,
        String saleMode,
        List<AssetLineResponseDTO> assets,
        long unitOrLotPriceCents,
        boolean negotiable,
        DisclosureResponseDTO disclosure,
        Set<String> deliveryMethods,
        long deliveryFeeCents,
        Instant expiresAt,
        String fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents,
        String state,
        String reviewReason,
        Instant publishedAt,
        String stockId,
        String baseUnit,
        int unitsPerPackage) implements HttpData {}
