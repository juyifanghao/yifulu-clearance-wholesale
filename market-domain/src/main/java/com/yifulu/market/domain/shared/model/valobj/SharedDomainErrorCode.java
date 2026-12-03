package com.yifulu.market.domain.shared.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 共享领域值对象与跨子域基础业务错误码。 */
public enum SharedDomainErrorCode implements ErrorCode {
    DROPSHIP_PICKUP_NOT_SUPPORTED, EMPTY_SHIPMENT, EVIDENCE_REQUIRED, FULFILLMENT_INVARIANT, IMAGES_REQUIRED, INVALID_MERCHANT_STATE, INVALID_REFUND_SHIPMENT, OVER_RECEIPT, PRICE_MUST_BE_POSITIVE, REFUND_AMOUNT_EXCEEDED, REFUND_QUANTITY_EXCEEDED, WAREHOUSE_SUPPLIER_NOT_ALLOWED;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    SharedDomainErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    SharedDomainErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    SharedDomainErrorCode(ErrorCategory category, boolean definiteRejection) {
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
