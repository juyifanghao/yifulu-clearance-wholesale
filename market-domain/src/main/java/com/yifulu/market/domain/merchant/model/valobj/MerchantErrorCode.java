package com.yifulu.market.domain.merchant.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 商家准入、店铺资料、自提点与代发供应商领域错误码。 */
public enum MerchantErrorCode implements ErrorCode {
    CANNOT_CHANGE_MERCHANT_OWNER, CATEGORY_NOT_ALLOWED, INVALID_INVOICE_LEAD_DAYS, INVALID_MERCHANT_READINESS, INVALID_MERCHANT_ROLE, INVALID_SUPPLIER_STATE, MERCHANT_NOT_ACTIVE, MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE(
            ErrorCategory.CONFLICT,
            true), ONE_MERCHANT_PER_ORDER, SELF_OPERATED_INVOICE_POLICY_REQUIRED, SELLER_TYPE_UNCHANGED, SUPPLIER_DISABLED(
                    ErrorCategory.FORBIDDEN), SUPPLIER_MERCHANT_MISMATCH, SUPPLIER_NOT_ACTIVE, SUPPLIER_NOT_FOUND, TOO_MANY_SUPPLIER_MEMBERS;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    MerchantErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    MerchantErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    MerchantErrorCode(ErrorCategory category, boolean definiteRejection) {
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
