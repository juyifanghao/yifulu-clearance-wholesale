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
        int purchaseStep) implements HttpData {}
