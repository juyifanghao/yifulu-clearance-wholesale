package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 六模式运费策略枚举（默认向后兼容固定运费 FIXED）。 */
public enum FreightMode implements CodedEnum {
    FIXED, FREE, PER_UNIT, BY_WEIGHT, FREIGHT_COLLECT, NEGOTIATED_FREIGHT;

    @Override
    public ErrorCode invalidError() {
        return TradeErrorCode.INVALID_FREIGHT_POLICY;
    }

    public static FreightMode parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(TradeErrorCode.INVALID_FREIGHT_POLICY);
        }
        String normalized = raw.strip();
        for (FreightMode value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(TradeErrorCode.INVALID_FREIGHT_POLICY);
    }
}
