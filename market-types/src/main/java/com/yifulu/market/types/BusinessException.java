package com.yifulu.market.types;

import java.util.Objects;
import java.util.Optional;

/** 可映射到 API 错误码的业务拒绝；不包含数据库、密钥或个人资料。 */
public sealed class BusinessException extends RuntimeException permits DatabaseRetryableConflict {
    private final String code;
    private final transient ErrorCode errorCode;

    public BusinessException(ErrorCode errorCode) {
        super(Objects.requireNonNull(errorCode, "errorCode").code());
        this.code = errorCode.code();
        this.errorCode = errorCode;
    }

    public BusinessException(String code) {
        super(code);
        this.code = code;
        this.errorCode = ErrorCodeRegistry.find(code).orElse(null);
    }

    public String code() {
        return code;
    }

    public Optional<ErrorCode> errorCode() {
        if (errorCode != null) {
            return Optional.of(errorCode);
        }
        return ErrorCodeRegistry.find(code);
    }

    public ErrorCategory category() {
        return errorCode().map(ErrorCode::category).orElse(ErrorCategory.UNPROCESSABLE);
    }

    public static void require(boolean condition, ErrorCode errorCode) {
        Objects.requireNonNull(errorCode, "errorCode");
        if (!condition) {
            throw new BusinessException(errorCode);
        }
    }

    public static void require(boolean condition, String code) {
        if (!condition) {
            throw new BusinessException(code);
        }
    }
}
