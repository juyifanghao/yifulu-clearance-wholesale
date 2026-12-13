package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 交易订单生命周期状态值对象。 */
public enum TradeOrderState implements CodedEnum {
    AWAITING_FREIGHT_QUOTE, AWAITING_FREIGHT_CONFIRM, PENDING_PAYMENT, CLOSING, ACTIVE, COMPLETED, CLOSED, CANCELLED, PAYMENT_EXCEPTION;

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

    public boolean isAwaitingFreightQuote() {
        return this == AWAITING_FREIGHT_QUOTE;
    }

    public boolean isAwaitingFreightConfirm() {
        return this == AWAITING_FREIGHT_CONFIRM;
    }

    public boolean isAwaitingFreight() {
        return this == AWAITING_FREIGHT_QUOTE || this == AWAITING_FREIGHT_CONFIRM;
    }

    public boolean isPayableWindow() {
        return this == PENDING_PAYMENT || this == CLOSING;
    }

    public boolean isCancellableUnpaidWindow() {
        return this == AWAITING_FREIGHT_QUOTE
                || this == AWAITING_FREIGHT_CONFIRM
                || this == PENDING_PAYMENT
                || this == CLOSING;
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
