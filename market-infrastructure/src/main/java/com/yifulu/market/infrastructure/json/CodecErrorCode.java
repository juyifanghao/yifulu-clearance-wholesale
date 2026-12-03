package com.yifulu.market.infrastructure.json;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** JSON 编解码与请求结构边界校验错误码。 */
public enum CodecErrorCode implements ErrorCode {
    DUPLICATE_JSON_FIELD, DUPLICATE_SET_VALUE, FLOATING_POINT_NOT_ALLOWED, INVALID_JSON, JSON_ARRAY_LIMIT, JSON_EXPECTED_BOOLEAN, JSON_EXPECTED_LIST, JSON_EXPECTED_MAP, JSON_EXPECTED_OBJECT, JSON_EXPECTED_STRING, JSON_INTEGER_REQUIRED, JSON_MAP_KEY, JSON_REQUIRED_PRIMITIVE, JSON_SIZE_LIMIT, JSON_TOO_DEEP, UNKNOWN_FIELD, UNSUPPORTED_GENERIC_TYPE, UNSUPPORTED_JSON_TYPE;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    CodecErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    CodecErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    CodecErrorCode(ErrorCategory category, boolean definiteRejection) {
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
