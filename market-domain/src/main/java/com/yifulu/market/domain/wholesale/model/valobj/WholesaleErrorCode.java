package com.yifulu.market.domain.wholesale.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 批发报价、阶梯价、起批步长与混批门槛领域错误码。 */
public enum WholesaleErrorCode implements ErrorCode {
    BELOW_MINIMUM, DUPLICATE_SKU, EMPTY_MIXED_GROUP, FIRST_TIER_MUST_START_AT_ONE, INVALID_MIXED_MINIMUM, INVALID_MIXED_THRESHOLD, INVALID_PURCHASE_STEP, INVALID_SAMPLE_POLICY, INVALID_TIERS, MIXED_GROUP_MISMATCH, MIXED_POLICY_DISABLED, MIXED_THRESHOLD_NOT_MET, MIXED_UNIT_MISMATCH, TIERS_NOT_STRICTLY_INCREASING, TIER_PRICE_INCREASE, TOO_MANY_SPECS;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    WholesaleErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    WholesaleErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    WholesaleErrorCode(ErrorCategory category, boolean definiteRejection) {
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
