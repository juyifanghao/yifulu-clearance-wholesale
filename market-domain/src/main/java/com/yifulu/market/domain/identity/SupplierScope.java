package com.yifulu.market.domain.identity;

/** 当前账号可进入的代发供应商作用域。 */
public record SupplierScope(String supplierId, String merchantId, String supplierName, String state) {}
