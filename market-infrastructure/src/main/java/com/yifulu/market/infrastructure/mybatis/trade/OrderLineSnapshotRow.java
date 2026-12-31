package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;

/** 常购清单最近成交订单行零 PII 轻量投影（仅单一规范构造器以兼容 MyBatis 自动映射）。 */
public record OrderLineSnapshotRow(
        String orderId,
        String merchantId,
        LocalDateTime createdAt,
        String lineId,
        String listingId,
        String title,
        int quantity,
        long goodsCents) {}
