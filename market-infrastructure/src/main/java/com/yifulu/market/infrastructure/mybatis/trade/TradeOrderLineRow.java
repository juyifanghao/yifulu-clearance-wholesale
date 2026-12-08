package com.yifulu.market.infrastructure.mybatis.trade;

/** 交易订单行与多池退款预算账本子表只读行模型（对应 trade_order_line）。 */
public record TradeOrderLineRow(
        String orderId,
        String lineId,
        String listingId,
        String stockId,
        long contentVersion,
        String title,
        int quantity,
        long goodsCents,
        String priceBasis,
        String disclosureSnapshot,
        String quotationId,
        String fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents,
        int shippedQty,
        int receivedQty,
        int heldQty,
        int paidRefundQty,
        long heldCents,
        long paidRefundCents,
        int unshippedRefundedQty,
        int inTransitRefundedQty) {}
