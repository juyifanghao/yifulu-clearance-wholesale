package com.yifulu.market.domain.shared.model.valobj;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 卖家公开身份与经营主体类型（仅平台审核员可核定）。 */
public enum SellerType implements CodedEnum {
    SELF_OPERATED, FACTORY, MERCHANT;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_SELLER_TYPE;
    }

    public static SellerType parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(CommonErrorCode.INVALID_SELLER_TYPE);
        }
        String normalized = raw.strip();
        for (SellerType value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(CommonErrorCode.INVALID_SELLER_TYPE);
    }

    public static SellerType fromNullable(String raw) {
        return raw == null || raw.isBlank() ? null : parse(raw);
    }
}
