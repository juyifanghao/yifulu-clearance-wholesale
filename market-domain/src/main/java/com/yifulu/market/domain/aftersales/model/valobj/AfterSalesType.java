package com.yifulu.market.domain.aftersales.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 售后申请类型：仅退款 vs 退货退款。 */
public enum AfterSalesType implements CodedEnum {
    REFUND_ONLY, RETURN_REFUND;

    @Override
    public String invalidCode() {
        return "INVALID_AFTERSALES_TYPE";
    }

    public static AfterSalesType parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException("INVALID_AFTERSALES_TYPE");
        }
        String normalized = raw.strip();
        for (AfterSalesType value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException("INVALID_AFTERSALES_TYPE");
    }

    public boolean isRefundOnly() {
        return this == REFUND_ONLY;
    }

    public boolean isReturnRefund() {
        return this == RETURN_REFUND;
    }
}
