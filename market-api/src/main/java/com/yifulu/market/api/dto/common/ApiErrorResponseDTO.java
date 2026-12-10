package com.yifulu.market.api.dto.common;

/** 标准非命令错误 HTTP 响应信封：{@code {"code": "...", "message": "...", "requestId": "..."}}。 */
public record ApiErrorResponseDTO(String requestId, String code, String message) implements HttpData {
    public static ApiErrorResponseDTO of(String requestId, String code) {
        return new ApiErrorResponseDTO(requestId, code, code);
    }
}
