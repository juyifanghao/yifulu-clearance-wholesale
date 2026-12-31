package com.yifulu.market.infrastructure.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ThreadPoolExecutor;
import org.junit.jupiter.api.Test;

class GatewayHttpClientsTest {

    @Test
    void reusesSharedClientPerConnectTimeoutAndEnforcesNoRedirects() {
        HttpClient defaultFirst = GatewayHttpClients.sharedDefault();
        HttpClient defaultSecond = GatewayHttpClients.shared(Duration.ofSeconds(5));
        assertSame(defaultFirst, defaultSecond);
        assertEquals(Optional.of(Duration.ofSeconds(5)), defaultFirst.connectTimeout());
        assertEquals(HttpClient.Redirect.NEVER, defaultFirst.followRedirects());
        assertTrue(defaultFirst.executor().isPresent(), "Shared HttpClient must bind a bounded daemon executor");
        assertTrue(defaultFirst.executor().get() instanceof ThreadPoolExecutor);
        ThreadPoolExecutor executor = (ThreadPoolExecutor) defaultFirst.executor().get();
        assertEquals(4, executor.getCorePoolSize());
        assertTrue(executor.allowsCoreThreadTimeOut());
        assertTrue(executor.getMaximumPoolSize() <= 16);

        HttpClient wechatPayFirst = GatewayHttpClients.shared(GatewayHttpClients.WECHAT_PAY_CONNECT_TIMEOUT);
        HttpClient wechatPaySecond = GatewayHttpClients.shared(Duration.ofSeconds(8));
        assertSame(wechatPayFirst, wechatPaySecond);
        assertNotSame(defaultFirst, wechatPayFirst);
        assertEquals(Optional.of(Duration.ofSeconds(8)), wechatPayFirst.connectTimeout());
        assertEquals(HttpClient.Redirect.NEVER, wechatPayFirst.followRedirects());

        assertThrows(NullPointerException.class, () -> GatewayHttpClients.shared(null));
        assertThrows(IllegalArgumentException.class, () -> GatewayHttpClients.shared(Duration.ZERO));
        assertThrows(IllegalArgumentException.class, () -> GatewayHttpClients.shared(Duration.ofSeconds(-1)));
        assertThrows(IllegalArgumentException.class,
                () -> GatewayHttpClients.requestBuilder("https://example.com", Duration.ZERO));
    }

    @Test
    void noDirectHttpClientBuilderOutsideGatewayHttpClientsInInfrastructureMain() throws IOException {
        Path srcMain = resolveInfraMainDir();
        List<String> offenders = new ArrayList<>();
        try (var stream = Files.walk(srcMain)) {
            for (Path file : stream.filter(p -> p.toString().endsWith(".java")).toList()) {
                if (file.getFileName().toString().equals("GatewayHttpClients.java")) {
                    continue;
                }
                String content = Files.readString(file, StandardCharsets.UTF_8);
                if (content.contains("HttpClient.newBuilder()")) {
                    offenders.add(srcMain.relativize(file).toString().replace('\\', '/'));
                }
            }
        }
        assertTrue(offenders.isEmpty(),
                "Expected all HttpClient creation consolidated into GatewayHttpClients, found: " + offenders);
    }

    @Test
    void sendUtf8BoundedRejectsOversizeContentLengthAndChunkedStreams() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        try {
            server.createContext("/ok", exchange -> {
                byte[] body = "hello-bounded".getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, body.length);
                try (OutputStream os = exchange.getResponseBody()) {
                    os.write(body);
                }
            });
            server.createContext("/oversize-fixed", exchange -> {
                byte[] body = "x".repeat(4096).getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, body.length);
                try (OutputStream os = exchange.getResponseBody()) {
                    os.write(body);
                } catch (IOException ignored) {
                    // 客户端预检 Content-Length 拒读关闭流后服务端写入可能抛 Broken pipe
                }
            });
            server.createContext("/oversize-chunked", exchange -> {
                exchange.sendResponseHeaders(200, 0); // chunked transfer encoding (no Content-Length)
                try (OutputStream os = exchange.getResponseBody()) {
                    byte[] chunk = "y".repeat(512).getBytes(StandardCharsets.UTF_8);
                    for (int i = 0; i < 8; i++) {
                        os.write(chunk);
                        os.flush();
                    }
                } catch (IOException ignored) {
                    // 客户端超限中止关闭流后服务端写入可能抛异常
                }
            });
            server.start();
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();

            HttpRequest okReq = GatewayHttpClients.requestBuilder(baseUrl + "/ok", Duration.ofSeconds(5)).GET().build();
            HttpResponse<String> okResp = GatewayHttpClients.sendUtf8Bounded(
                    GatewayHttpClients.sharedDefault(), okReq, 64);
            assertEquals(200, okResp.statusCode());
            assertEquals("hello-bounded", okResp.body());

            HttpResponse<String> maxIntResp = GatewayHttpClients.sendUtf8Bounded(
                    GatewayHttpClients.sharedDefault(), okReq, Integer.MAX_VALUE);
            assertEquals(200, maxIntResp.statusCode());
            assertEquals("hello-bounded", maxIntResp.body());

            HttpRequest fixedReq = GatewayHttpClients.requestBuilder(baseUrl + "/oversize-fixed", Duration.ofSeconds(5))
                    .GET().build();
            assertThrows(GatewayHttpClients.ResponseBodyTooLargeException.class,
                    () -> GatewayHttpClients.sendUtf8Bounded(GatewayHttpClients.sharedDefault(), fixedReq, 128));

            HttpRequest chunkedReq = GatewayHttpClients
                    .requestBuilder(baseUrl + "/oversize-chunked", Duration.ofSeconds(5)).GET().build();
            assertThrows(GatewayHttpClients.ResponseBodyTooLargeException.class,
                    () -> GatewayHttpClients.sendUtf8Bounded(GatewayHttpClients.sharedDefault(), chunkedReq, 1024));
        } finally {
            server.stop(0);
        }
    }

    private static Path resolveInfraMainDir() {
        for (Path candidate : List.of(
                Path.of("src", "main", "java"),
                Path.of("market-infrastructure", "src", "main", "java"))) {
            if (Files.isDirectory(candidate)) {
                return candidate;
            }
        }
        throw new IllegalStateException("Cannot locate market-infrastructure/src/main/java");
    }
}
