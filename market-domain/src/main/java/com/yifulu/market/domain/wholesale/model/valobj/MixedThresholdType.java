package com.yifulu.market.domain.wholesale.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 同商家混批策略门槛类型：按数量汇总（QUANTITY）或按货款金额汇总（AMOUNT）。 */
public enum MixedThresholdType implements CodedEnum {
    QUANTITY, AMOUNT;

    @Override
    public ErrorCode invalidError() {
        return WholesaleErrorCode.INVALID_MIXED_THRESHOLD;
    }

    public static MixedThresholdType parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(WholesaleErrorCode.INVALID_MIXED_THRESHOLD);
        }
        String normalized = raw.strip();
        for (MixedThresholdType value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(WholesaleErrorCode.INVALID_MIXED_THRESHOLD);
    }

    public boolean isQuantity() {
        return this == QUANTITY;
    }

    public boolean isAmount() {
        return this == AMOUNT;
    }
}
