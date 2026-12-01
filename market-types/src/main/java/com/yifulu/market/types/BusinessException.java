package com.yifulu.market.types;
/** 可映射到 API 错误码的业务拒绝；不包含数据库、密钥或个人资料。 */
public sealed class BusinessException extends RuntimeException permits DatabaseRetryableConflict {
    private final String code;
    public BusinessException(String code) {
        super(code);
        this.code = code;
    }
    public String code() {
        return code;
    }
    public static void require(boolean condition, String code) {
        if (!condition)
            throw new BusinessException(code);
    }
}
