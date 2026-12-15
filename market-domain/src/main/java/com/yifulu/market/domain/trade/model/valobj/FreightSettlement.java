package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 运费结算口径快照：区分线上随单预付（PREPAID_ONLINE）、线下专线到付（COLLECT_ON_DELIVERY）与混合结算（MIXED）。 */
public enum FreightSettlement implements CodedEnum {
    PREPAID_ONLINE, COLLECT_ON_DELIVERY, MIXED;

    @Override
    public ErrorCode invalidError() {
        return TradeErrorCode.INVALID_FREIGHT_POLICY;
    }

    public static FreightSettlement parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(TradeErrorCode.INVALID_FREIGHT_POLICY);
        }
        String normalized = raw.strip();
        for (FreightSettlement value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(TradeErrorCode.INVALID_FREIGHT_POLICY);
    }
}
