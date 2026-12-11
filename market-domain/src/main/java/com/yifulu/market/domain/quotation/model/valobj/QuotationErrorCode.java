package com.yifulu.market.domain.quotation.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 清仓议价单申请、报价与锁价有效期领域错误码。 */
public enum QuotationErrorCode implements ErrorCode {
    BUYER_ACCOUNT_DISABLED, CHECKOUT_QUOTE_EXPIRED, INVALID_QUOTE_BINDING, INVALID_QUOTE_EXPIRY, INVALID_QUOTE_STATE, NEGOTIATION_DISABLED, QUOTE_ALREADY_USED, QUOTE_BELOW_MIN_UNIT_PRICE, QUOTE_EXPIRED_OR_UNAVAILABLE, QUOTE_NOT_OWNED, QUOTE_SCOPE_MISMATCH, WHOLESALE_QUOTATION_NOT_SUPPORTED;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    QuotationErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    QuotationErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    QuotationErrorCode(ErrorCategory category, boolean definiteRejection) {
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
