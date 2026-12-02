package com.yifulu.market.domain.invoice.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 买家常用发票抬头档案生命周期状态：有效可用 vs 已逻辑删除。 */
public enum InvoiceProfileState implements CodedEnum {
    ACTIVE, DELETED;

    @Override
    public String invalidCode() {
        return "INVALID_INVOICE_PROFILE_STATE";
    }

    public static InvoiceProfileState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException("INVALID_INVOICE_PROFILE_STATE");
        }
        String normalized = raw.strip();
        for (InvoiceProfileState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException("INVALID_INVOICE_PROFILE_STATE");
    }

    public boolean isActive() {
        return this == ACTIVE;
    }

    public boolean isDeleted() {
        return this == DELETED;
    }
}
