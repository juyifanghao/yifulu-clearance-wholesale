package com.yifulu.market.api.dto.common;

import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;

public enum MarketScene implements CodedEnum {
    CLEARANCE, WHOLESALE;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_SCENE;
    }
}
