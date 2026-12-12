package com.yifulu.market.domain.aftersales.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 售后与争议单生命周期状态值对象。 */
public enum AfterSalesState implements CodedEnum {
    APPLIED, COUNTER_OFFERED, REJECTED, DISPUTED, RETURN_REQUIRED, RETURN_IN_TRANSIT, APPROVED, REFUNDING, REFUNDED, CLOSED;

    @Override
    public ErrorCode invalidError() {
        return AfterSalesErrorCode.INVALID_AFTERSALES_STATE;
    }

    public static AfterSalesState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
        }
        String normalized = raw.strip();
        for (AfterSalesState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(AfterSalesErrorCode.INVALID_AFTERSALES_STATE);
    }

    /** 终态：不允许任何后续状态流转。 */
    public boolean isTerminal() {
        return this == CLOSED || this == REFUNDED;
    }

    /** 兼容字符串状态入参的终态判定（未知/空值按非终态处理，不抛异常）。 */
    public static boolean isTerminal(String raw) {
        if (raw == null || raw.isBlank()) {
            return false;
        }
        String normalized = raw.strip();
        for (AfterSalesState value : values()) {
            if (value.name().equals(normalized)) {
                return value.isTerminal();
            }
        }
        return false;
    }

    /** 买家在退款打款前可主动撤回的阶段。 */
    public boolean isWithdrawable() {
        return this == APPLIED
                || this == COUNTER_OFFERED
                || this == REJECTED
                || this == DISPUTED
                || this == RETURN_REQUIRED
                || this == APPROVED;
    }

    /** 允许商家初审或平台仲裁的阶段。 */
    public boolean isReviewable() {
        return this == APPLIED || this == DISPUTED;
    }
}
