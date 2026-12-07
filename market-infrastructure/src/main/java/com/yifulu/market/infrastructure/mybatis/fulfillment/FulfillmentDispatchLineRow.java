package com.yifulu.market.infrastructure.mybatis.fulfillment;

/** 供应商代发派单明细表（{@code fulfillment_dispatch_line}）持久化映射行对象。 */
public record FulfillmentDispatchLineRow(
        String dispatchId,
        String lineId,
        String listingId,
        String title,
        String supplierSkuCode,
        int quantity,
        Long supplierCostCents,
        int shippedQty,
        int refundedQty) {}
