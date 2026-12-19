package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 结算预览、交易订单状态机与退款预算守恒领域错误码。 */
public enum TradeErrorCode implements ErrorCode {
    AFTERSALES_BLOCKS_NEW_SHIPMENT, AFTERSALES_BLOCKS_RECEIPT, BUYER_ADDRESS_LIMIT_EXCEEDED, BUYER_ADDRESS_NOT_FOUND(
            ErrorCategory.NOT_FOUND, false), BUYER_FAVORITE_LIMIT_EXCEEDED, CHECKOUT_CHANGED_REPREVIEW(
                    ErrorCategory.CONFLICT,
                    true), CLEARANCE_DISCLOSURE_ACK_REQUIRED, DELIVERY_NOT_SUPPORTED, DUPLICATE_ORDER_LINE, DUPLICATE_PENDING_ORDER(
                            ErrorCategory.CONFLICT,
                            true), DUPLICATE_SELECTION, EMPTY_REFUND, EXCEPTION_REFUND_INCOMPLETE, FREIGHT_ALREADY_REFUNDED, FREIGHT_REFUND_REQUIRES_FULL_UNSHIPPED_ORDER, HISTORICAL_REFUND_QUANTITY_EXCEEDED, HISTORICAL_REFUND_SOURCE_REQUIRED, INCONSISTENT_HISTORICAL_REFUND, INVALID_FREIGHT_POLICY, INVALID_ORDER_LINE, INVALID_ORDER_LINES, INVALID_ORDER_STATE, INVALID_PAYMENT_STATE, INVALID_PURCHASE_PURPOSE, INVALID_REFUND_ATTRIBUTION, INVALID_SELECTIONS, INVALID_STOCK, NEGATIVE_RECEIPT_DELTA, NON_DIVISIBLE_LINE_AFTERSALES_IN_PROGRESS, ONE_SCENE_PER_ORDER, ORDER_ALREADY_PAID, ORDER_AMOUNT_MISMATCH, ORDER_EXPIRED, ORDER_FREIGHT_NOT_CONFIRMABLE, ORDER_FREIGHT_NOT_QUOTABLE, ORDER_NOT_ACTIVE, ORDER_NOT_CANCELLABLE, ORDER_NOT_CLOSING, ORDER_NOT_FULFILLABLE, ORDER_NOT_INVOICABLE, ORDER_NOT_PAID, ORDER_NOT_PAYABLE, OVERSHIP, PRICE_CHANGED(
                                    ErrorCategory.CONFLICT,
                                    true), REFUND_ALREADY_ATTRIBUTED, REFUND_BUDGET_INVARIANT, REFUND_HOLD_MISMATCH;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    TradeErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    TradeErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    TradeErrorCode(ErrorCategory category, boolean definiteRejection) {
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
