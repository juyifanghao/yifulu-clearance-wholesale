package com.yifulu.market.domain.invoice.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 发票购方抬头主体类型：企业单位（必须提供税号） vs 个人。 */
public enum InvoiceBuyerKind implements CodedEnum {
    ENTERPRISE, PERSONAL;

    @Override
    public ErrorCode invalidError() {
        return InvoiceErrorCode.INVALID_INVOICE_BUYER_KIND;
    }

    public static InvoiceBuyerKind parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(InvoiceErrorCode.INVALID_INVOICE_BUYER_KIND);
        }
        String normalized = raw.strip();
        for (InvoiceBuyerKind value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(InvoiceErrorCode.INVALID_INVOICE_BUYER_KIND);
    }

    public boolean isEnterprise() {
        return this == ENTERPRISE;
    }

    public boolean isPersonal() {
        return this == PERSONAL;
    }
}
