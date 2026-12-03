package com.yifulu.market.domain.fulfillment.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 包裹发货、门店自提核销、代发派单、电子面单与物流轨迹领域错误码。 */
public enum FulfillmentErrorCode implements ErrorCode {
    DISPATCH_FULFILLMENT_INVARIANT, DISPATCH_NOT_SHIPPABLE, DUPLICATE_DISPATCH_LINE, EMPTY_RECEIPT, INVALID_ATTEMPTS, INVALID_CORRECTION_COUNT, INVALID_DISPATCH_LINES, INVALID_DISPATCH_STATE, INVALID_PICKUP_CODE, INVALID_PICKUP_EXPIRY, INVALID_RECEIPT_QUANTITY, INVALID_SHIPMENT_LINE, INVALID_SHIPMENT_REFUND_QUANTITY, INVALID_TRACKING_SOURCE, INVALID_WECHAT_LOGISTICS_TYPE, INVALID_WECHAT_SHIPPING_STATE, LOGISTICS_TRACKING_NOT_CONFIGURED(
            ErrorCategory.SERVICE_UNAVAILABLE,
            true), MIXED_FULFILLMENT_OWNER_IN_SHIPMENT, NO_REMAINING_SHIPMENT, PICKUP_ALREADY_USED_OR_UNAVAILABLE, PICKUP_CODE_EXPIRED, PICKUP_CODE_UNAVAILABLE, PICKUP_HAS_NO_TRACKING, PICKUP_NO_TRACKING, PICKUP_POINT_DISABLED, PICKUP_POINT_MERCHANT_MISMATCH, PICKUP_POINT_MISMATCH, PICKUP_POINT_NOT_FOUND, PICKUP_POINT_REQUIRED, PICKUP_REQUIRES_HANDOVER, SHIPMENT_CANCEL_EXCEEDS_QUANTITY, SHIPMENT_TRACKING_LOCKED, SHIP_EXCEEDS_DISPATCH, TRACKING_CORRECTION_LIMIT_REACHED, TRACKING_UNCHANGED, WAYBILL_NOT_CONFIGURED(
                    ErrorCategory.SERVICE_UNAVAILABLE,
                    true), WAYBILL_OUTCOME_UNKNOWN(ErrorCategory.UNPROCESSABLE, false), WECHAT_SHIPPING_NOT_RETRYABLE;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    FulfillmentErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    FulfillmentErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    FulfillmentErrorCode(ErrorCategory category, boolean definiteRejection) {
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
