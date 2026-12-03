package com.yifulu.market.domain.invoice.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 电子发票类型：普通发票 vs 增值税专用发票（专票要求企业抬头与完整开户/注册信息）。 */
public enum InvoiceType implements CodedEnum {
    NORMAL, SPECIAL;

    @Override
    public ErrorCode invalidError() {
        return InvoiceErrorCode.INVALID_INVOICE_TYPE;
    }

    public static InvoiceType parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(InvoiceErrorCode.INVALID_INVOICE_TYPE);
        }
        String normalized = raw.strip();
        for (InvoiceType value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(InvoiceErrorCode.INVALID_INVOICE_TYPE);
    }

    public boolean isNormal() {
        return this == NORMAL;
    }

    public boolean isSpecial() {
        return this == SPECIAL;
    }
}
