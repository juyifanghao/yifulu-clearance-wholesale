package com.yifulu.market.domain.cart.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 批发进货单加购与变更领域错误码。 */
public enum CartErrorCode implements ErrorCode {
    CART_CHANGED_REPREVIEW(ErrorCategory.CONFLICT,
            true), CART_LIMIT, DUPLICATE_CART_ITEM, INVALID_CART_BATCH, INVALID_CART_MUTATION;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    CartErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    CartErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    CartErrorCode(ErrorCategory category, boolean definiteRejection) {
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
