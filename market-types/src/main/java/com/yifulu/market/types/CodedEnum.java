package com.yifulu.market.types;

/** 枚举关联的受控业务错误码，供边界编解码器在非法字符串输入时抛出精确领域异常。 */
public interface CodedEnum {
    default ErrorCode invalidError() {
        return null;
    }

    default String invalidCode() {
        ErrorCode error = invalidError();
        if (error != null) {
            return error.code();
        }
        throw new UnsupportedOperationException("Either invalidError() or invalidCode() must be implemented");
    }
}
