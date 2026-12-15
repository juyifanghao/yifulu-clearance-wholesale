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
        int unitsPerPackage,
        List<String> allowedPickupPointIds) implements HttpData {
    public ClearanceLotResponseDTO(
            String id, long version, String merchantId, String title, String category, String saleMode,
            List<AssetLineResponseDTO> assets, long unitOrLotPriceCents, boolean negotiable,
            DisclosureResponseDTO disclosure, Set<String> deliveryMethods, long deliveryFeeCents, Instant expiresAt,
            String fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents, String state,
            String reviewReason, Instant publishedAt, String stockId, String baseUnit, int unitsPerPackage) {
        this(id, version, merchantId, title, category, saleMode, assets, unitOrLotPriceCents, negotiable, disclosure,
                deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode,
                supplierCostCents, state, reviewReason, publishedAt, stockId, baseUnit, unitsPerPackage, List.of());
    }
}
