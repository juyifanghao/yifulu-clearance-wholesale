package com.yifulu.market.domain.merchant.model.valobj;

import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 商家经营主体生命周期状态：待准入审核、正常经营、已驳回、已暂停。 */
public enum MerchantState implements CodedEnum {
    APPLIED, ACTIVE, REJECTED, SUSPENDED;

    @Override
    public ErrorCode invalidError() {
        return SharedDomainErrorCode.INVALID_MERCHANT_STATE;
    }

    public static MerchantState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(SharedDomainErrorCode.INVALID_MERCHANT_STATE);
        }
        String normalized = raw.strip();
        for (MerchantState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(SharedDomainErrorCode.INVALID_MERCHANT_STATE);
    }

    public boolean isActive() {
        return this == ACTIVE;
    }

    public boolean isReviewable() {
        return this == APPLIED;
    }

    public boolean isResubmittable() {
        return this == REJECTED;
    }

    public boolean isSuspended() {
        return this == SUSPENDED;
    }

    public boolean allowsStorefrontEdit() {
        return this == ACTIVE || this == SUSPENDED;
    }

    public boolean allowsMemberGrant() {
        return this == APPLIED || this == ACTIVE;
    }

    public boolean reservesPayeeRef() {
        return this == ACTIVE || this == SUSPENDED;
    }
}
