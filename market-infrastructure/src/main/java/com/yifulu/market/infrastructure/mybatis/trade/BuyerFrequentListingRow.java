package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 买家常购清单零 PII SQL 聚合投影行（仅单一规范构造器以兼容 MyBatis 自动映射）。 */
public record BuyerFrequentListingRow(
        String listingId,
        String scene,
        int orderCount,
        long totalPurchasedQty,
        LocalDateTime lastPurchasedAt,
        String lastOrderId) {}
