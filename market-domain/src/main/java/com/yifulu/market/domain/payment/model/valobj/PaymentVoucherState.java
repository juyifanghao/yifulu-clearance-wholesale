package com.yifulu.market.domain.payment.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;

/** 对公银行转账水单凭证状态：待核验、待双人复核（大额初核）、已核验实收、已驳回、随单关闭。 */
public enum PaymentVoucherState implements CodedEnum {
    SUBMITTED, PRE_VERIFIED, VERIFIED, REJECTED, CLOSED;

    @Override
    public ErrorCode invalidError() {
        return PaymentErrorCode.PAYMENT_STATE_CONFLICT;
    }

    public static PaymentVoucherState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(PaymentErrorCode.PAYMENT_STATE_CONFLICT);
        }
        String normalized = raw.strip();
        for (PaymentVoucherState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(PaymentErrorCode.PAYMENT_STATE_CONFLICT);
    }

    public boolean isSubmitted() {
        return this == SUBMITTED;
    }

    public boolean isPreVerified() {
        return this == PRE_VERIFIED;
    }

    public boolean isVerified() {
        return this == VERIFIED;
    }

    public boolean isRejected() {
        return this == REJECTED;
    }

    public boolean isClosed() {
        return this == CLOSED;
    }

    /** 是否已离开待财务核验队列（注：CLOSED 水单在迟到入账核验通过场景下仍可审核通过）。 */
    public boolean isTerminal() {
        return this != SUBMITTED && this != PRE_VERIFIED;
    }

    public boolean canReview(boolean approved) {
        return this == SUBMITTED || this == PRE_VERIFIED || (approved && this == CLOSED);
    }
}
