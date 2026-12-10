package com.yifulu.market.api.dto.common;

/** 命令写端点成功 HTTP 响应信封：{@code {"data": ..., "replayed": false, "requestId": "...", "txOutcome": "COMMITTED"}}。 */
public record ApiCommandResponseDTO<T>(String requestId, String txOutcome, boolean replayed, T data) {}
