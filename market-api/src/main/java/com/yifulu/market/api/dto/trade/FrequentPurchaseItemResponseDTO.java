package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

/** 买家常购清单单项聚合与当前可售水合视图。 */
public record FrequentPurchaseItemResponseDTO(
        String listingId,
        String scene,
        String title,
        String merchantId,
        String merchantName,
        String image,
        String unit,
        int orderCount,
        int totalPurchasedQty,
        long lastUnitPriceCents,
        Instant lastPurchasedAt,
        boolean purchasable,
        int available,
        long currentPriceCents,
        int minOrderQty,
        int purchaseStep,
        int effectiveMinQty,
        boolean mixedWaivable) implements HttpData {
    public FrequentPurchaseItemResponseDTO(
            String listingId,
            String scene,
            String title,
            String merchantId,
            String merchantName,
            String image,
            String unit,
            int orderCount,
            int totalPurchasedQty,
            long lastUnitPriceCents,
            Instant lastPurchasedAt,
            boolean purchasable,
            int available,
            long currentPriceCents,
            int minOrderQty,
            int purchaseStep) {
        this(
                listingId,
                scene,
                title,
                merchantId,
                merchantName,
                image,
                unit,
                orderCount,
                totalPurchasedQty,
                lastUnitPriceCents,
                lastPurchasedAt,
                purchasable,
                available,
                currentPriceCents,
                minOrderQty,
                purchaseStep,
                Math.max(1, minOrderQty),
                false);
    }
}
