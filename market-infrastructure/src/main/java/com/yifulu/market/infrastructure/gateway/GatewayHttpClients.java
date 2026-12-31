package com.yifulu.market.infrastructure.gateway;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.SSLSession;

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
    public static final int DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
    private static final int READ_BUFFER_BYTES = 8 * 1024;

    private static final ExecutorService SHARED_EXECUTOR = newBoundedDaemonExecutor();
    private static final ConcurrentHashMap<Duration, HttpClient> CLIENTS_BY_CONNECT_TIMEOUT = new ConcurrentHashMap<>();

    private GatewayHttpClients() {
    }

    /** 响应体超过允许上限时抛出的受控 IO 异常（在超限瞬间即中止关闭输入流，避免大响应体打爆堆内存）。 */
    public static final class ResponseBodyTooLargeException extends IOException {
        private final int maxBytes;
        private final long observedBytes;

        public ResponseBodyTooLargeException(int maxBytes, long observedBytes) {
            super("HTTP response body exceeds maxBytes=" + maxBytes + " (observed=" + observedBytes + ")");
            this.maxBytes = maxBytes;
            this.observedBytes = observedBytes;
        }

        public int maxBytes() {
            return maxBytes;
        }

        public long observedBytes() {
            return observedBytes;
        }
    }

    private static ExecutorService newBoundedDaemonExecutor() {
        AtomicInteger threadSeq = new AtomicInteger(1);
        ThreadFactory daemonFactory = runnable -> {
            Thread thread = new Thread(runnable, "gateway-http-" + threadSeq.getAndIncrement());
            thread.setDaemon(true);
            return thread;
        };
        ThreadPoolExecutor executor = new ThreadPoolExecutor(
                4,
                16,
                60L,
                TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(64),
                daemonFactory,
                new ThreadPoolExecutor.CallerRunsPolicy());
        executor.allowCoreThreadTimeOut(true);
        return executor;
    }

    /** 返回默认连接超时（5s）的共享 {@link HttpClient}。 */
    public static HttpClient sharedDefault() {
        return shared(DEFAULT_CONNECT_TIMEOUT);
    }

    /** 按连接超时复用共享 {@link HttpClient}（统一 {@code Redirect.NEVER} 与有界守护线程池）。 */
    public static HttpClient shared(Duration connectTimeout) {
        Objects.requireNonNull(connectTimeout, "connectTimeout");
        if (connectTimeout.isZero() || connectTimeout.isNegative()) {
            throw new IllegalArgumentException("connectTimeout must be positive");
        }
        return CLIENTS_BY_CONNECT_TIMEOUT.computeIfAbsent(connectTimeout, timeout -> HttpClient.newBuilder()
                .connectTimeout(timeout)
                .followRedirects(HttpClient.Redirect.NEVER)
                .executor(SHARED_EXECUTOR)
                .build());
    }

    /** 发送请求并以 UTF-8 有界读取响应正文（默认上限 {@value #DEFAULT_MAX_RESPONSE_BYTES} 字节）。 */
    public static HttpResponse<String> sendUtf8(Duration connectTimeout, HttpRequest request)
            throws IOException, InterruptedException {
        return sendUtf8Bounded(shared(connectTimeout), request, DEFAULT_MAX_RESPONSE_BYTES);
    }

    /** 使用指定连接超时对应的共享客户端发送请求，并以流式上限有界读取 UTF-8 响应正文。 */
    public static HttpResponse<String> sendUtf8Bounded(Duration connectTimeout, HttpRequest request, int maxBytes)
            throws IOException, InterruptedException {
        return sendUtf8Bounded(shared(connectTimeout), request, maxBytes);
    }

    /** 基于 {@link HttpResponse.BodyHandlers#ofInputStream()} 先检 {@code Content-Length} 再流式上限读取 UTF-8 响应正文。 */
    public static HttpResponse<String> sendUtf8Bounded(HttpClient client, HttpRequest request, int maxBytes)
            throws IOException, InterruptedException {
        Objects.requireNonNull(client, "client");
        Objects.requireNonNull(request, "request");
        if (maxBytes <= 0) {
            throw new IllegalArgumentException("maxBytes must be positive");
        }
        HttpResponse<InputStream> raw = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
        String body;
        try (InputStream in = raw.body()) {
            OptionalLong contentLength = raw.headers().firstValueAsLong("Content-Length");
            if (contentLength.isPresent() && contentLength.getAsLong() > maxBytes) {
                throw new ResponseBodyTooLargeException(maxBytes, contentLength.getAsLong());
            }
            if (in == null) {
                body = "";
            } else {
                int initialCapacity = contentLength.isPresent() && contentLength.getAsLong() > 0
                        ? (int) Math.min(contentLength.getAsLong(), 64 * 1024L)
                        : 1024;
                ByteArrayOutputStream out = new ByteArrayOutputStream(initialCapacity);
                byte[] buffer = new byte[(int) Math.min(READ_BUFFER_BYTES, (long) maxBytes + 1L)];
                long totalRead = 0L;
                int read;
                while ((read = in.read(buffer)) != -1) {
                    totalRead += read;
                    if (totalRead > maxBytes) {
                        throw new ResponseBodyTooLargeException(maxBytes, totalRead);
                    }
                    out.write(buffer, 0, read);
                }
                body = out.toString(StandardCharsets.UTF_8);
            }
        }
        return new BoundedStringHttpResponse(raw, body);
    }

    private static final class BoundedStringHttpResponse implements HttpResponse<String> {
        private final HttpResponse<InputStream> delegate;
        private final String body;

        private BoundedStringHttpResponse(HttpResponse<InputStream> delegate, String body) {
            this.delegate = delegate;
            this.body = body;
        }

        @Override
        public int statusCode() {
            return delegate.statusCode();
        }

        @Override
        public HttpRequest request() {
            return delegate.request();
        }

        @Override
        public Optional<HttpResponse<String>> previousResponse() {
            return Optional.empty();
        }

        @Override
        public HttpHeaders headers() {
            return delegate.headers();
        }

        @Override
        public String body() {
            return body;
        }

        @Override
        public Optional<SSLSession> sslSession() {
            return delegate.sslSession();
        }

        @Override
        public URI uri() {
            return delegate.uri();
        }

        @Override
        public HttpClient.Version version() {
            return delegate.version();
        }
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
