package com.yifulu.market.infrastructure.mybatis.catalog.row;

import java.time.LocalDateTime;

/** 库存预占主表行对象（对应 stock_reservation，彻底剔除 legacy stocktakeCandidates）。 */
public record StockReservationRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        LocalDateTime expiresAt,
        String state) {}
