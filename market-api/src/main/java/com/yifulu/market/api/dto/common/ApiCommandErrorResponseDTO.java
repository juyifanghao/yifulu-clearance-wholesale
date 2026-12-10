package com.yifulu.market.api.dto.common;

/** 命令写端点错误 HTTP 响应信封：{@code {"code": "...", "message": "...", "requestId": "...", "txOutcome": "REJECTED"|"UNKNOWN"}}。 */
public record ApiCommandErrorResponseDTO(String requestId, String code, String message, String txOutcome)
        implements
            HttpData {
    public static ApiCommandErrorResponseDTO of(String requestId, String code, String txOutcome) {
        return new ApiCommandErrorResponseDTO(requestId, code, code, txOutcome);
    }
}
