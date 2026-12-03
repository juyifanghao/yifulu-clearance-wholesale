package com.yifulu.market.api;
import java.util.Map;
public final class Transport {
    private Transport() {
    }
    public record Request(String method, String path, Map<String, String> query, Map<String, String> headers,
            String body, String remoteAddress) {}
    public record Response(int status, String contentType, byte[] body, Map<String, String> headers) {}
}
