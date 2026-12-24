package com.yifulu.market.api.dto.cart;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.List;
import java.util.Map;

/** 买家进货车聚合视图响应（对应 {@code GET /api/cart}）。 */
public record CartViewResponseDTO(
        String id,
        long version,
        String ownerId,
        List<CartItemResponseDTO> items,
        List<CartMerchantGroupDTO> merchantGroups) implements HttpData {
    public record CartLineDTO(
            String listingId,
            String merchantId,
            int quantity,
            long seenVersion,
            boolean selected,
            String title,
            String skuCode,
            String spuId,
            Map<String, String> specs,
            String unit,
            Integer minOrderQty,
            Integer purchaseStep,
            Integer matchedTierThreshold,
            Long unitPriceCents,
            Long lineSubtotalCents,
            Integer available,
            String mixedGroupId,
            Boolean waiveSkuMinimum,
            boolean purchasable,
            Boolean versionChanged,
            String statusCode,
            List<String> deliveryMethods,
            String firstImage) implements HttpData {}

    public record MixedBatchProgressDTO(
            String mixedGroupId,
            String thresholdType,
            long minimum,
            long current,
            long shortfall,
            boolean satisfied,
            boolean waiveSkuMinimum,
            boolean skuMinimumWaived,
            String quantityUnit,
            boolean unitConflict) implements HttpData {}

    public record CartMerchantGroupDTO(
            String merchantId,
            String merchantName,
            String sellerType,
            boolean merchantActive,
            List<CartLineDTO> lines,
            List<MixedBatchProgressDTO> mixedProgress,
            int selectedCount,
            long selectedGoodsCents,
            boolean canCheckout) implements HttpData {}
}
