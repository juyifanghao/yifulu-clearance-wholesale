package com.yifulu.market.domain.quotation.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 清仓议价单持久化生命周期状态：待报价、已报价、已接受、已消费转单、已撤回。 */
public enum QuotationState implements CodedEnum {
    REQUESTED, ISSUED, ACCEPTED, CONSUMED, WITHDRAWN;

    @Override
    public ErrorCode invalidError() {
        return QuotationErrorCode.INVALID_QUOTE_STATE;
    }

    public static QuotationState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(QuotationErrorCode.INVALID_QUOTE_STATE);
        }
        String normalized = raw.strip();
        for (QuotationState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(QuotationErrorCode.INVALID_QUOTE_STATE);
    }

    public boolean isRequested() {
        return this == REQUESTED;
    }

    public boolean isIssued() {
        return this == ISSUED;
    }

    public boolean isAccepted() {
        return this == ACCEPTED;
    }

    public boolean isIssuable() {
        return this == REQUESTED || this == ISSUED;
    }

    public boolean isWithdrawable() {
        return this == REQUESTED || this == ISSUED || this == ACCEPTED;
    }

    public boolean isTerminal() {
        return this == CONSUMED || this == WITHDRAWN;
    }
}
