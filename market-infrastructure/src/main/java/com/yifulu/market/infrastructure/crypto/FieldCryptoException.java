package com.yifulu.market.infrastructure.crypto;

import java.util.Objects;

/** 字段级加解密与盲索引组件的受控运行时异常。 */
public final class FieldCryptoException extends RuntimeException {
    private static final long serialVersionUID = 1L;
    private final FieldCryptoErrorCode errorCode;

    public FieldCryptoException(FieldCryptoErrorCode errorCode, String message) {
        super(message);
        this.errorCode = Objects.requireNonNull(errorCode, "errorCode");
    }

    public FieldCryptoException(FieldCryptoErrorCode errorCode, String message, Throwable cause) {
        super(message, cause);
        this.errorCode = Objects.requireNonNull(errorCode, "errorCode");
    }

    public FieldCryptoErrorCode errorCode() {
        return errorCode;
    }
}
