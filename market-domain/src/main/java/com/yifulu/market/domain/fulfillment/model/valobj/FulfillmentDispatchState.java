package com.yifulu.market.domain.fulfillment.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 合作供应商一件代发派单状态：待发货、部分发货、已发齐、未发全退取消。 */
public enum FulfillmentDispatchState implements CodedEnum {
    PENDING, PARTIALLY_SHIPPED, SHIPPED, CANCELLED;

    @Override
    public ErrorCode invalidError() {
        return FulfillmentErrorCode.INVALID_DISPATCH_STATE;
    }

    public static FulfillmentDispatchState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(FulfillmentErrorCode.INVALID_DISPATCH_STATE);
        }
        String normalized = raw.strip();
        for (FulfillmentDispatchState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(FulfillmentErrorCode.INVALID_DISPATCH_STATE);
    }

    public boolean isPending() {
        return this == PENDING;
    }

    public boolean isPartiallyShipped() {
        return this == PARTIALLY_SHIPPED;
    }

    public boolean isShipped() {
        return this == SHIPPED;
    }

    public boolean isCancelled() {
        return this == CANCELLED;
    }

    public boolean isShippable() {
        return this == PENDING || this == PARTIALLY_SHIPPED;
    }

    public boolean isTerminal() {
        return this == SHIPPED || this == CANCELLED;
    }
}
