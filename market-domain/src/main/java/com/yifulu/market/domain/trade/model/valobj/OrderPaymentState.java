package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 交易订单收款事实状态值对象。 */
public enum OrderPaymentState implements CodedEnum {
    UNPAID, PAID, CAPTURED_EXCEPTION, REFUNDED_EXCEPTION;

    @Override
    public String invalidCode() {
        return "INVALID_PAYMENT_STATE";
    }

    public static OrderPaymentState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException("INVALID_PAYMENT_STATE");
        }
        String normalized = raw.strip();
        for (OrderPaymentState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException("INVALID_PAYMENT_STATE");
    }

    public boolean isPaid() {
        return this == PAID;
    }

    public boolean isUnpaid() {
        return this == UNPAID;
    }

    public boolean isException() {
        return this == CAPTURED_EXCEPTION || this == REFUNDED_EXCEPTION;
    }
}
