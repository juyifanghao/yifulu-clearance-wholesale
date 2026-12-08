package com.yifulu.market.infrastructure.mybatis.fulfillment;

/** 售后商品行与多池来源表（{@code after_sales_line}）持久化映射行对象。 */
public record AfterSalesLineRow(
        String caseId,
        String lineId,
        int quantity,
        long amountCents,
        int unshippedQty,
        int postReceiptQty,
        int inTransitQty,
        String targetShipmentId,
        int settledUnshippedQty) {}
