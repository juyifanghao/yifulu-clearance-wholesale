package com.yifulu.market.infrastructure.mybatis.row;

/** /api/me 归属供应商查询行对象。 */
public record MeSupplierRow(
        String supplierId,
        String merchantId,
        String supplierName,
        String state) {}
