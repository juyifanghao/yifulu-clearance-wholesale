package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 库存预占明细子表行对象（对应 stock_reservation_line）。 */
public record StockReservationLineRow(
        String reservationId,
        String stockId,
        int quantity) {}
