package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

/** 买家云端商品收藏列表单项响应 DTO（复用目录实时水合结果并显式标记 available / stale）。 */
public record BuyerFavoriteItemResponseDTO(
        String listingId,
        String scene,
        String title,
        String firstImage,
        Long unitPriceCents,
        String unit,
        String merchantId,
        String shopName,
        String sellerType,
        String availability,
        boolean available,
        String status,
        Instant createdAt) implements HttpData {}
