package com.yifulu.market.infrastructure.mybatis.row;

/** 供应商代发对账明细行对象。 */
public record SupplierReconciliationRow(
        String dispatchId,
        String orderId,
        String supplierId,
        String dispatchState,
        String orderState,
        String lineId,
        String supplierSkuCode,
        int quantity,
        int shippedQty,
        int refundedQty,
        Long supplierCostCents) {}
