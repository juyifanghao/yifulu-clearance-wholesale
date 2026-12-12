package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.api.dto.merchant.ShopResponseDTO;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/** 公开商品目录列表项与商品详情强类型响应（对应 {@code GET /api/catalog} 与 {@code GET /api/catalog/{listingId}}）。 */
public record CatalogItemResponseDTO(
        String id,
        String scene,
        String merchantId,
        String merchantName,
        String sellerType,
        long listingVersion,
        int available,
        String availability,
        String title,
        String category,
        String saleMode,
        long priceCents,
        Long moqUnitPriceCents,
        long minPurchaseTotalCents,
        Long lowestUnitPriceCents,
        Boolean mixedMoqWaivable,
        Boolean negotiable,
        DisclosureResponseDTO disclosure,
        List<PublicAssetDTO> assets,
        List<String> deliveryMethods,
        long deliveryFeeCents,
        String fulfillmentMode,
        long contentVersion,
        Instant expiresAt,
        String spuId,
        String skuCode,
        Map<String, String> specs,
        String unit,
        Integer minOrderQty,
        Integer purchaseStep,
        List<TierResponseDTO> tiers,
        String mixedGroupId,
        MixedBatchPolicyResponseDTO mixedPolicy,
        String description,
        List<String> images,
        List<ShopResponseDTO.PickupPointDTO> pickupPoints,
        List<SiblingSkuDTO> siblingSkus) implements HttpData {
    public record PublicAssetDTO(String name, int quantity, String unit) implements HttpData {}

    public record SiblingSkuDTO(
            String listingId,
            String offerId,
            String skuCode,
            String title,
            Map<String, String> specs,
            String unit,
            int minOrderQty,
            int purchaseStep,
            List<TierResponseDTO> tiers,
            long priceCents,
            long moqUnitPriceCents,
            long minPurchaseTotalCents,
            long lowestUnitPriceCents,
            boolean mixedMoqWaivable,
            String mixedGroupId,
            String fulfillmentMode,
            long deliveryFeeCents,
            int available,
            String availability) implements HttpData {}
}
