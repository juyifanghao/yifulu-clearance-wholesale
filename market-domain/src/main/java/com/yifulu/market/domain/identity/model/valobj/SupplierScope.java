package com.yifulu.market.domain.identity.model.valobj;

/** 当前账号可进入的代发供应商作用域。 */
public record SupplierScope(String supplierId, String merchantId, String supplierName, String state) {
    public boolean isActive() {
        return AccountLifecycleState.ACTIVE.name().equals(state);
    }
}
