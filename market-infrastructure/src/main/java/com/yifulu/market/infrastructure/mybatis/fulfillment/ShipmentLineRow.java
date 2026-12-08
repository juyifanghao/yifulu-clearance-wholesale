package com.yifulu.market.infrastructure.mybatis.fulfillment;

/** 包裹商品行明细表（{@code shipment_line}）持久化映射行对象。 */
public record ShipmentLineRow(
        String shipmentId,
        String lineId,
        int quantity,
        int receivedQty,
        int inTransitRefundedQty) {}
