package com.yifulu.market.api.dto.common;

import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;

public enum DeliveryMethod implements CodedEnum {
    SHIP, PICKUP;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_DELIVERY;
    }
}
