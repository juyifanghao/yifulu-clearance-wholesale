package com.yifulu.market.domain.payment.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 支付单、对公水单核验、退款单与支付渠道配置领域错误码。 */
public enum PaymentErrorCode implements ErrorCode {
    BANK_CHANNEL_DISABLED, BANK_PAYMENT_NOT_PENDING, BANK_SELF_OPERATED_ONLY, DUPLICATE_STATEMENT_ROW, INVALID_BANK_RECEIVED_TIME, INVALID_PAYMENT_CHANNEL, INVALID_REFUNDED_UNIT, INVALID_REFUND_AMOUNT, INVALID_REFUND_TIME, NOT_BANK_PAYMENT, NOT_WECHAT_PAYMENT, PAYMENT_ALREADY_CONFIRMED, PAYMENT_AMOUNT_INVALID, PAYMENT_CHANNEL_ALREADY_SELECTED, PAYMENT_CHANNEL_NOT_ENABLED(
            ErrorCategory.SERVICE_UNAVAILABLE,
            true), PAYMENT_FACT_MISMATCH, PAYMENT_NOT_CONFIRMED, PAYMENT_NOT_PENDING, PAYMENT_ORDER_MISMATCH, PAYMENT_PAYER_MISMATCH, PAYMENT_RESULT_UNKNOWN(
                    ErrorCategory.UNPROCESSABLE, false), PAYMENT_STATE_CONFLICT(ErrorCategory.CONFLICT,
                            true), REFUND_ALREADY_CONFIRMED, REFUND_APPROVAL_REQUIRED, REFUND_CANCEL_STATE_CONFLICT(
                                    ErrorCategory.CONFLICT,
                                    true), REFUND_FACT_MISMATCH, REFUND_IN_PROGRESS_BLOCKS_INVOICE, REFUND_NOT_ABNORMAL, REFUND_NOT_REQUESTED, SECOND_PAYMENT_NEEDS_RECONCILIATION, VOUCHER_ALREADY_REVIEWED, VOUCHER_REVIEW_REQUIRED, WECHAT_ACCOUNT_NOT_CONFIGURED(
                                            ErrorCategory.SERVICE_UNAVAILABLE,
                                            true), WECHAT_API_KEY_NOT_CONFIGURED(ErrorCategory.SERVICE_UNAVAILABLE,
                                                    true), WECHAT_LOGIN_REQUIRED, WECHAT_ORDER_PAID, WECHAT_PAYMENT_TIME_INVALID, WECHAT_PAY_NOT_CONFIGURED(
                                                            ErrorCategory.SERVICE_UNAVAILABLE,
                                                            true), WECHAT_PUBLIC_KEY_NOT_CONFIGURED(
                                                                    ErrorCategory.SERVICE_UNAVAILABLE,
                                                                    true), WECHAT_REFUND_ABNORMAL, WECHAT_REFUND_STATE_UNKNOWN(
                                                                            ErrorCategory.UNPROCESSABLE,
                                                                            false), WECHAT_RESULT_UNKNOWN(
                                                                                    ErrorCategory.UNPROCESSABLE,
                                                                                    false), WECHAT_SHIPPING_NOT_CONFIGURED(
                                                                                            ErrorCategory.SERVICE_UNAVAILABLE,
                                                                                            true);

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    PaymentErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    PaymentErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    PaymentErrorCode(ErrorCategory category, boolean definiteRejection) {
        this.category = category;
        this.definiteRejection = definiteRejection;
    }

    @Override
    public String code() {
        return name();
    }

    @Override
    public ErrorCategory category() {
        return category;
    }

    @Override
    public boolean definiteRejection() {
        return definiteRejection;
    }
}
