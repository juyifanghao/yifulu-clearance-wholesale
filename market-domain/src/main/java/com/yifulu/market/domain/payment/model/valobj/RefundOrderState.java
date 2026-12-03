package com.yifulu.market.domain.payment.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 退款意图单生命周期状态：待财务复核、渠道执行中、结果未知、渠道异常、已成功、已取消。 */
public enum RefundOrderState implements CodedEnum {
    REQUESTED, EXECUTING, UNKNOWN, ABNORMAL, SUCCEEDED, CANCELLED;

    @Override
    public ErrorCode invalidError() {
        return PaymentErrorCode.PAYMENT_STATE_CONFLICT;
    }

    public static RefundOrderState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(PaymentErrorCode.PAYMENT_STATE_CONFLICT);
        }
        String normalized = raw.strip();
        for (RefundOrderState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(PaymentErrorCode.PAYMENT_STATE_CONFLICT);
    }

    public boolean isRequested() {
        return this == REQUESTED;
    }

    public boolean isExecuting() {
        return this == EXECUTING;
    }

    public boolean isUnknown() {
        return this == UNKNOWN;
    }

    public boolean isAbnormal() {
        return this == ABNORMAL;
    }

    public boolean isSucceeded() {
        return this == SUCCEEDED;
    }

    public boolean isCancelled() {
        return this == CANCELLED;
    }

    public boolean isTerminal() {
        return this == SUCCEEDED || this == CANCELLED;
    }

    /** 仍处于未完结的退款处理链路（含待审批、执行中、未知待查单、异常待收口）。 */
    public boolean isActive() {
        return !isTerminal();
    }

    /** 已获财务授权且正在渠道受理或结果待查单的在途状态。 */
    public boolean isInFlight() {
        return this == EXECUTING || this == UNKNOWN;
    }

    /** 允许独立财务人工确认/线下收口的状态集合。 */
    public boolean isConfirmableManually() {
        return isActive();
    }

    /** 已获独立财务授权后允许接收渠道回调/查单结果（成功或异常）的状态集合。 */
    public boolean isConfirmableByChannel() {
        return this == EXECUTING || this == UNKNOWN || this == ABNORMAL;
    }
}
