package com.yifulu.market.trigger;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** HTTP 接入层传输信封错误码（与领域业务错误码隔离）。 */
public enum TransportErrorCode implements ErrorCode {
    INVALID_REQUEST(ErrorCategory.BAD_REQUEST, false), REQUEST_TOO_LARGE(ErrorCategory.PAYLOAD_TOO_LARGE,
            false), INTERNAL_ERROR(ErrorCategory.INTERNAL, false);

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    TransportErrorCode(ErrorCategory category, boolean definiteRejection) {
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
