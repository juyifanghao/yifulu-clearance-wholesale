package com.yifulu.market.infrastructure.gateway;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 外部 HTTP 网关共享 {@link HttpClient} 工厂（基于 JDK 17 标准 {@code java.net.http.HttpClient}）。
 *
 * <p>按连接超时延迟复用不可变客户端实例，统一禁用重定向跟随（{@link HttpClient.Redirect#NEVER}），
 * 避免各适配器重复构建底层连接池与 Selector 线程，并保持各通道原有的超时与异常语义零退化。
 */
public final class GatewayHttpClients {
    public static final Duration DEFAULT_CONNECT_TIMEOUT = Duration.ofSeconds(5);
    public static final Duration DEFAULT_REQUEST_TIMEOUT = Duration.ofSeconds(10);
    public static final Duration WECHAT_PAY_CONNECT_TIMEOUT = Duration.ofSeconds(8);
    public static final Duration WECHAT_PAY_REQUEST_TIMEOUT = Duration.ofSeconds(20);

    private static final ConcurrentHashMap<Duration, HttpClient> CLIENTS_BY_CONNECT_TIMEOUT = new ConcurrentHashMap<>();

    private GatewayHttpClients() {
    }

    /** 返回默认连接超时（5s）的共享 {@link HttpClient}。 */
    public static HttpClient sharedDefault() {
        return shared(DEFAULT_CONNECT_TIMEOUT);
    }

    /** 按连接超时复用共享 {@link HttpClient}（统一 {@code Redirect.NEVER}）。 */
    public static HttpClient shared(Duration connectTimeout) {
        Objects.requireNonNull(connectTimeout, "connectTimeout");
        if (connectTimeout.isZero() || connectTimeout.isNegative()) {
            throw new IllegalArgumentException("connectTimeout must be positive");
        }
        return CLIENTS_BY_CONNECT_TIMEOUT.computeIfAbsent(connectTimeout, timeout -> HttpClient.newBuilder()
                .connectTimeout(timeout)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build());
    }

    /** 发送请求并以 UTF-8 读取响应正文（使用指定连接超时对应的共享客户端）。 */
    public static HttpResponse<String> sendUtf8(Duration connectTimeout, HttpRequest request)
            throws IOException, InterruptedException {
        Objects.requireNonNull(request, "request");
        return shared(connectTimeout).send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    /** 构造带指定请求超时的 {@link HttpRequest.Builder}。 */
    public static HttpRequest.Builder requestBuilder(String url, Duration requestTimeout) {
        Objects.requireNonNull(url, "url");
        Objects.requireNonNull(requestTimeout, "requestTimeout");
        if (requestTimeout.isZero() || requestTimeout.isNegative()) {
            throw new IllegalArgumentException("requestTimeout must be positive");
        }
        return HttpRequest.newBuilder(URI.create(url)).timeout(requestTimeout);
    }

    /** 使用默认超时与共享客户端发送带请求体和请求头的 HTTP 请求（UTF-8）。 */
    public static HttpResponse<String> sendMethodUtf8(
            String method,
            String url,
            Map<String, String> headers,
            String body,
            Duration requestTimeout) throws IOException, InterruptedException {
        Objects.requireNonNull(method, "method");
        var builder = requestBuilder(url, requestTimeout);
        if (headers != null) {
            headers.forEach(builder::header);
        }
        String payload = body == null ? "" : body;
        builder.method(method, payload.isEmpty()
                ? HttpRequest.BodyPublishers.ofString("", StandardCharsets.UTF_8)
                : HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8));
        return sendUtf8(DEFAULT_CONNECT_TIMEOUT, builder.build());
    }
}
