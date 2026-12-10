package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 进货车明细子表只读行模型（对应 cart_item，含显式保序字段 sort_order）。 */
public record CartItemRow(
        String cartId,
        String listingId,
        String merchantId,
        int quantity,
        long seenVersion,
        boolean selected,
        int sortOrder,
        LocalDateTime updatedAt) {}
