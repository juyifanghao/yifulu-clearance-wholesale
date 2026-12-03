package com.yifulu.market.domain.payment.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 支付指令单生命周期状态：待支付/待核验、确认实收成功、确认未付或迟到前已关闭。 */
public enum PaymentOrderState implements CodedEnum {
    PENDING, SUCCEEDED, CLOSED;

    @Override
    public ErrorCode invalidError() {
        return PaymentErrorCode.PAYMENT_STATE_CONFLICT;
    }

    public static PaymentOrderState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(PaymentErrorCode.PAYMENT_STATE_CONFLICT);
        }
        String normalized = raw.strip();
        for (PaymentOrderState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(PaymentErrorCode.PAYMENT_STATE_CONFLICT);
    }

    public boolean isPending() {
        return this == PENDING;
    }

    public boolean isPaid() {
        return this == SUCCEEDED;
    }

    public boolean isClosed() {
        return this == CLOSED;
    }

    /** 是否已结束正常待付流程（SUCCEEDED 或 CLOSED；注：CLOSED 仍可承接迟到入账事实转为 SUCCEEDED）。 */
    public boolean isTerminal() {
        return this == SUCCEEDED || this == CLOSED;
    }

    /** 尚未确认实收前（PENDING 或 CLOSED）均允许承接渠道/银行实收事实。 */
    public boolean acceptsConfirmation() {
        return this != SUCCEEDED;
    }
}
