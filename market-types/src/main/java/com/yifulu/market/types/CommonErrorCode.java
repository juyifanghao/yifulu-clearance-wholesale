package com.yifulu.market.types;

/** 跨层通用业务与并发控制错误码（纯 JDK，无 Web/HTTP 框架依赖）。 */
public enum CommonErrorCode implements ErrorCode {
    ACCOUNT_DISABLED(ErrorCategory.FORBIDDEN), CHANNEL_CLOSE_ADAPTER_REQUIRED, DATABASE_CONSTRAINT_CONFLICT(
            ErrorCategory.CONFLICT), DATABASE_RETRYABLE_CONFLICT(ErrorCategory.CONFLICT), FORBIDDEN(
                    ErrorCategory.FORBIDDEN), IDEMPOTENCY_CONFLICT(ErrorCategory.CONFLICT), IDEMPOTENCY_TYPE_CONFLICT(
                            ErrorCategory.CONFLICT), INVALID_AMOUNT, INVALID_ARGUMENT(ErrorCategory.BAD_REQUEST,
                                    true), INVALID_CREDENTIALS(ErrorCategory.UNAUTHORIZED,
                                            true), INVALID_DELIVERY, INVALID_FULFILLMENT_MODE, INVALID_INSTANT, INVALID_PHONE, INVALID_QUANTITY, INVALID_SCENE, INVALID_SELLER_TYPE, INVALID_SIMULATED_OUTCOME, INVALID_TIME_RANGE, MAKER_CHECKER_REQUIRED(
                                                    ErrorCategory.FORBIDDEN), NOT_FOUND(
                                                            ErrorCategory.NOT_FOUND), NOT_TEST_PAYMENT, PC_STOREFRONT_DISABLED(
                                                                    ErrorCategory.FORBIDDEN,
                                                                    true), PRIVILEGE_ESCALATION_FORBIDDEN(
                                                                            ErrorCategory.FORBIDDEN,
                                                                            true), RATE_LIMITED(
                                                                                    ErrorCategory.RATE_LIMITED), SCENE_NOT_ENABLED, SELF_APPROVAL_FORBIDDEN(
                                                                                            ErrorCategory.FORBIDDEN), SELF_ARBITRATION_FORBIDDEN(
                                                                                                    ErrorCategory.FORBIDDEN), SELF_DISABLE_FORBIDDEN(
                                                                                                            ErrorCategory.FORBIDDEN), SELF_ROLE_BINDING_FORBIDDEN(
                                                                                                                    ErrorCategory.FORBIDDEN,
                                                                                                                    true), SELLER_TYPE_NOT_ENABLED, SUSPEND_BEFORE_REVISION, TEST_CHANNEL_DISABLED, UNAUTHORIZED(
                                                                                                                            ErrorCategory.UNAUTHORIZED), UNIQUE_CLAIM_CONFLICT(
                                                                                                                                    ErrorCategory.CONFLICT), UNKNOWN_COMMAND, VERSION_CONFLICT(
                                                                                                                                            ErrorCategory.CONFLICT);

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    CommonErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    CommonErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    CommonErrorCode(ErrorCategory category, boolean definiteRejection) {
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
