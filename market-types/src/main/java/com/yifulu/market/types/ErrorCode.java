package com.yifulu.market.types;

/** 受控业务与协议错误码唯一契约。 */
public interface ErrorCode {
    String code();

    default ErrorCategory category() {
        return ErrorCategory.UNPROCESSABLE;
    }

    default boolean definiteRejection() {
        return category() == ErrorCategory.UNPROCESSABLE;
    }
}
