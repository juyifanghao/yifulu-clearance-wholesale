package com.yifulu.market.infrastructure.mybatis.row;

import java.time.LocalDateTime;

/** 物流/自提包裹查询行对象。 */
public record ShipmentSummaryRow(
        String id,
        long version,
        String orderId,
        String merchantId,
        String supplierId,
        String method,
        String carrier,
        String trackingNo,
        String state,
        LocalDateTime updatedAt) {}
