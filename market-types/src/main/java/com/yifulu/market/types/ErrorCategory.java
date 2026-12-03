package com.yifulu.market.types;

/** 受控业务与协议错误语义分类（纯 JDK 领域语义，不依赖 HTTP/Servlet/Spring Web）。 */
public enum ErrorCategory {
    BAD_REQUEST, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, PAYLOAD_TOO_LARGE, UNPROCESSABLE, RATE_LIMITED, SERVICE_UNAVAILABLE, INTERNAL
}
