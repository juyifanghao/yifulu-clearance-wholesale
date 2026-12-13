package com.yifulu.market.domain.invoice.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 发票抬头档案、自营蓝票开具与红字冲正领域错误码。 */
public enum InvoiceErrorCode implements ErrorCode {
    INVALID_BANK_ACCOUNT, INVALID_BANK_NAME, INVALID_INVOICE_BUYER_KIND, INVALID_INVOICE_EMAIL, INVALID_INVOICE_ISSUER_MODE, INVALID_INVOICE_PROFILE_STATE, INVALID_INVOICE_STATE, INVALID_INVOICE_TYPE, INVALID_INVOICE_VERIFICATION, INVALID_REGISTER_ADDRESS, INVALID_REGISTER_PHONE, INVALID_TAX_ID, INVOICE_ALREADY_EXISTS, INVOICE_AMOUNT_INVALID, INVOICE_AMOUNT_STALE, INVOICE_NOT_ISSUED, INVOICE_NOT_RED_FLUSH_REQUIRED, INVOICE_NOT_REQUESTED, INVOICE_PROFILE_DELETED, INVOICE_SELF_OPERATED_ONLY, INVOICE_TYPE_NOT_SUPPORTED_BY_SELLER, RED_FLUSH_AMOUNT_MISMATCH, RED_FLUSH_AMOUNT_VERIFICATION_REQUIRED, RED_FLUSH_DOCUMENT_MISMATCH, RED_FLUSH_INVOICE_NO_DUPLICATE, SPECIAL_INVOICE_FIELDS_REQUIRED, SPECIAL_INVOICE_REQUIRES_ENTERPRISE;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    InvoiceErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    InvoiceErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    InvoiceErrorCode(ErrorCategory category, boolean definiteRejection) {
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
