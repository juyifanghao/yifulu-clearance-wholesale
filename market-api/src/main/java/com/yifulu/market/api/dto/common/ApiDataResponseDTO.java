package com.yifulu.market.api.dto.common;

/** 标准读/非命令成功 HTTP 响应信封：{@code {"data": ..., "requestId": "..."}}。 */
public record ApiDataResponseDTO<T>(String requestId, T data) {}
