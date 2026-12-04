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

    /** 是否属于并发持久化/租约争用冲突（跨层解耦，避免用例层硬编码基础设施错误码字面量）。 */
    default boolean isPersistenceContention() {
        return false;
    }
}
