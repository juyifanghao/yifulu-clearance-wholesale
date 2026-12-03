package com.yifulu.market.domain.payment.model.valobj;

import com.yifulu.market.types.BusinessException;

/** 对公银行转账水单凭证状态：待核验、已核验实收、已驳回、随单关闭。 */
public enum PaymentVoucherState {
    SUBMITTED, VERIFIED, REJECTED, CLOSED;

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
        return this != SUBMITTED;
    }

    public boolean canReview(boolean approved) {
        return this == SUBMITTED || (approved && this == CLOSED);
    }
}
