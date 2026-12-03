package com.yifulu.market.domain.aftersales.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 平台退货争议仲裁处置方式：认可已寄回退货直接进入退款（ACCEPT_RETURN），或要求买家重新寄回（REQUIRE_RESHIP）。 */
public enum AfterSalesReturnDisposition implements CodedEnum {
    ACCEPT_RETURN, REQUIRE_RESHIP;

    @Override
    public ErrorCode invalidError() {
        return AfterSalesErrorCode.INVALID_RETURN_DISPOSITION;
    }

    public static AfterSalesReturnDisposition parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(AfterSalesErrorCode.INVALID_RETURN_DISPOSITION);
        }
        String normalized = raw.strip();
        for (AfterSalesReturnDisposition value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(AfterSalesErrorCode.INVALID_RETURN_DISPOSITION);
    }

    public boolean isAcceptReturn() {
        return this == ACCEPT_RETURN;
    }

    public boolean isRequireReship() {
        return this == REQUIRE_RESHIP;
    }
}
