package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code /api/me} 活跃代发供应商成员查询行对象。 */
public record ActiveSupplierAccessRow(
        String supplierId,
        String merchantId,
        String supplierName,
        String state) {}
