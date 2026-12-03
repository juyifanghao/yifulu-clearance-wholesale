package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 交易订单生命周期状态值对象。 */
public enum TradeOrderState implements CodedEnum {
    PENDING_PAYMENT, CLOSING, ACTIVE, COMPLETED, CLOSED, CANCELLED, PAYMENT_EXCEPTION;

    @Override
    public ErrorCode invalidError() {
        return TradeErrorCode.INVALID_ORDER_STATE;
    }

    public static TradeOrderState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(TradeErrorCode.INVALID_ORDER_STATE);
        }
        String normalized = raw.strip();
        for (TradeOrderState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(TradeErrorCode.INVALID_ORDER_STATE);
    }

    public boolean isPayableWindow() {
        return this == PENDING_PAYMENT || this == CLOSING;
    }

    public boolean isActive() {
        return this == ACTIVE;
    }

    public boolean isCompleted() {
        return this == COMPLETED;
    }

    public boolean isClosed() {
        return this == CLOSED;
    }

    public boolean isCancelled() {
        return this == CANCELLED;
    }

    public boolean isPaymentException() {
        return this == PAYMENT_EXCEPTION;
    }

    public boolean isTerminal() {
        return this == COMPLETED || this == CLOSED || this == CANCELLED;
    }
}
