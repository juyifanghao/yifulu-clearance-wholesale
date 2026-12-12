package com.yifulu.market.domain.aftersales.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 售后申请、退货验收、平台仲裁与历史退款归属领域错误码。 */
public enum AfterSalesErrorCode implements ErrorCode {
    AFTERSALES_BLOCKS_HANDOVER, AFTERSALES_CANNOT_WITHDRAW, AFTERSALES_NOT_APPROVED, AFTERSALES_POOL_REQUIRED, COMPENSATION_FREIGHT_NOT_SUPPORTED, COMPENSATION_REQUIRES_FULFILLED_ORDER, COMPENSATION_TYPE_MISMATCH, COUNTER_OFFER_NOT_SUPPORTED, DISPUTE_WINDOW_EXPIRED, HISTORICAL_REFUND_CASE_REQUIRED, HISTORICAL_REFUND_EVIDENCE_REQUIRED, HISTORICAL_REFUND_TARGET_UNRESOLVED, HISTORICAL_SHIPMENT_REVIEW_REQUIRED, INCONSISTENT_SHIPMENT_REFUND, INVALID_AFTERSALES_ACTION, INVALID_AFTERSALES_STATE, INVALID_AFTERSALES_TYPE, INVALID_ASSET_CLAIMS, INVALID_COMPENSATION_AMOUNT, INVALID_COUNTER_OFFER, INVALID_REFUND_ALLOCATION, INVALID_REFUND_POOL, INVALID_REFUND_STOCK, INVALID_RESOLUTION_MODE, INVALID_RETURN_DISPOSITION, ORDER_NOT_PAYMENT_EXCEPTION, REFUND_CHANNEL_ADAPTER_REQUIRED, REFUND_IN_PROGRESS, REFUND_REFERENCE_MISMATCH, REFUND_SHIPMENT_REQUIRED, RETURN_QUANTITY_EXCEEDS_RECEIPT, RETURN_SHIPMENT_WINDOW_EXPIRED;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    AfterSalesErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    AfterSalesErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    AfterSalesErrorCode(ErrorCategory category, boolean definiteRejection) {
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
