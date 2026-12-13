package com.yifulu.market.infrastructure.mybatis.merchant;

import java.time.LocalDateTime;

/** 商家公开店铺展示表（{@code storefront}）持久化行对象。 */
public record StorefrontRow(
        String merchantId,
        long version,
        String ownerId,
        String shopName,
        String logoRef,
        String intro,
        String servicePhone,
        String pickupAddress,
        LocalDateTime updatedAt,
        String freightConfigJson) {}
