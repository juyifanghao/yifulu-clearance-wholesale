package com.yifulu.market.infrastructure.mybatis.catalog.row;

import java.time.LocalDateTime;

/** 商品挂牌主表行对象（对应 listing）。 */
public record ListingRow(
        String id,
        long version,
        String merchantId,
        String scene,
        String targetId,
        String stockId,
        String spuId,
        String categoryCode,
        String title,
        long minPriceCents,
        long contentVersion,
        String state,
        String reviewReason,
        LocalDateTime publishedAt) {}
