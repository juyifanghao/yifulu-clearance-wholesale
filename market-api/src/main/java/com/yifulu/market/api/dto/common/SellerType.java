package com.yifulu.market.api.dto.common;

import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;

public enum SellerType implements CodedEnum {
    SELF_OPERATED, FACTORY, MERCHANT;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_SELLER_TYPE;
    }
}
