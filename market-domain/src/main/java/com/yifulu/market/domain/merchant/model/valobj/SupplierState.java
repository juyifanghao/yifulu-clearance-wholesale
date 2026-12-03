package com.yifulu.market.domain.merchant.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 代发/供货合作供应商档案启用状态。 */
public enum SupplierState implements CodedEnum {
    ACTIVE, DISABLED;

    @Override
    public ErrorCode invalidError() {
        return MerchantErrorCode.INVALID_SUPPLIER_STATE;
    }

    public static SupplierState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(MerchantErrorCode.INVALID_SUPPLIER_STATE);
        }
        String normalized = raw.strip();
        for (SupplierState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(MerchantErrorCode.INVALID_SUPPLIER_STATE);
    }

    public boolean isActive() {
        return this == ACTIVE;
    }

    public boolean isDisabled() {
        return this == DISABLED;
    }
}
