package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** {@code buyer_favorite} 表行映射 DTO。 */
public record BuyerFavoriteRow(
        String ownerId,
        String listingId,
        LocalDateTime createdAt) {}
