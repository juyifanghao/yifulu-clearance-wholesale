package com.yifulu.market.app;
import com.yifulu.market.cases.JobProgress;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicLong;
/** JDK 独立验收宿主，使用与 Spring 相同的业务/路由。不是 Spring Boot 运行证明。 */
public final class LocalServer {
    public static void main(String[] args) throws Exception {
        var env = System.getenv();
        var runtime = new RuntimeWiring(env);
        int port = Integer.parseInt(env.getOrDefault("PORT", "8080"));
        String host = env.getOrDefault("BIND_HOST", "127.0.0.1");
        // The JDK drains unread request bytes when closing an exchange. A short drain can
        // reset the connection while the client is still receiving an early rejection.
        // Both settings are read at HttpServer initialization and apply only to this host.
        System.getProperties().putIfAbsent("sun.net.httpserver.drainAmount", Integer.toString(512 * 1024));
        System.getProperties().putIfAbsent("sun.net.httpserver.maxReqTime", "60");
        var server = HttpServer.create(new InetSocketAddress(host, port), 64);
        server.setExecutor(new ThreadPoolExecutor(4, 16, 60, TimeUnit.SECONDS, new ArrayBlockingQueue<>(200),
                new ThreadPoolExecutor.CallerRunsPolicy()));
        Path web = Path.of(env.getOrDefault("WEB_DIR", "market-app/src/main/resources/static")).toAbsolutePath()
                .normalize();
        server.createContext("/", exchange -> {
            try {
                String path = exchange.getRequestURI().getPath();
                if (path.startsWith("/api/")) {
                    String method = exchange.getRequestMethod();
                    var headers = new TreeMap<String, String>();
                    exchange.getRequestHeaders().forEach((k, v) -> {
                        String lk = k.toLowerCase(Locale.ROOT);
                        headers.put(lk, "x-forwarded-for".equals(lk) ? String.join(", ", v) : v.get(0));
                    });
                    String remoteAddr = exchange.getRemoteAddress() != null
                            && exchange.getRemoteAddress().getAddress() != null
                                    ? exchange.getRemoteAddress().getAddress().getHostAddress()
                                    : "unknown";
                    String clientIp = runtime.proxyResolver.resolveClientIp(remoteAddr, headers);
                    var preflightRejected = runtime.router.preflight(method, path, headers, -1L, clientIp);
                    if (preflightRejected.isPresent()) {
                        sendApiResponse(exchange, preflightRejected.get(), true);
                        return;
                    }
                    Map<String, String> parsedQuery;
                    try {
                        parsedQuery = query(exchange.getRequestURI().getRawQuery());
                    } catch (IllegalArgumentException e) {
                        sendApiResponse(exchange, runtime.router.invalidRequest(method, path, headers, clientIp), true);
                        return;
                    }
                    boolean preflightedRoute = com.yifulu.market.trigger.ApiRouter.isUploadRoute(method, path)
                            || com.yifulu.market.trigger.ApiRouter.isReconcileRoute(method, path);
                    int maxBytes = com.yifulu.market.trigger.ApiRouter.maxBodyBytes(method, path);
                    byte[] bytes = exchange.getRequestBody().readNBytes(maxBytes + 1);
                    if (bytes.length > maxBytes) {
                        sendApiResponse(exchange, runtime.router.payloadTooLarge(method, path, headers, clientIp),
                                true);
                        return;
                    }
                    var response = runtime.router.handle(
                            new Request(method, path, parsedQuery, headers,
                                    new String(bytes, StandardCharsets.UTF_8), clientIp),
                            preflightedRoute);
                    sendApiResponse(exchange, response, false);
                } else {
                    if (!exchange.getRequestMethod().equals("GET")) {
                        exchange.sendResponseHeaders(405, -1);
                        return;
                    }
                    if (path.equals("/") && (Files.isRegularFile(web.resolve("console/index.html"))
                            || !Files.isRegularFile(web.resolve("index.html")))) {
                        String rawQuery = exchange.getRequestURI().getRawQuery();
                        exchange.getResponseHeaders().set("Location",
                                rawQuery == null || rawQuery.isEmpty() ? "/console/" : "/console/?" + rawQuery);
                        exchange.sendResponseHeaders(302, -1);
                        return;
                    }
                    String route = path.equals("/") ? "index.html" : path.substring(1);
                    Path file = web.resolve(route).normalize();
                    if (!file.startsWith(web) || Files.isSymbolicLink(file)) {
                        exchange.sendResponseHeaders(404, -1);
                        return;
                    }
                    if (Files.isDirectory(file) && !path.endsWith("/")) {
                        String clean = "/" + route.replaceAll("^/+", "") + "/";
                        String rawQuery = exchange.getRequestURI().getRawQuery();
                        exchange.getResponseHeaders().set("Location",
                                rawQuery == null || rawQuery.isEmpty() ? clean : clean + "?" + rawQuery);
                        exchange.sendResponseHeaders(301, -1);
                        return;
                    }
                    if (Files.isDirectory(file))
                        file = file.resolve("index.html");
                    if (Files.isSymbolicLink(file) || !Files.isRegularFile(file)) {
                        exchange.sendResponseHeaders(404, -1);
                        return;
                    }
                    String name = file.getFileName().toString();
                    int dot = name.lastIndexOf('.');
                    String ext = dot > 0 ? name.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
                    String type = switch (ext) {
                        case "html" -> "text/html; charset=utf-8";
                        case "js" -> "text/javascript; charset=utf-8";
                        case "css" -> "text/css; charset=utf-8";
                        case "svg" -> "image/svg+xml";
                        case "png" -> "image/png";
                        case "jpg", "jpeg" -> "image/jpeg";
                        case "webp" -> "image/webp";
                        case "ico" -> "image/x-icon";
                        default -> null;
                    };
                    if (type == null) {
                        exchange.sendResponseHeaders(404, -1);
                        return;
                    }
                    byte[] body = Files.readAllBytes(file);
                    exchange.getResponseHeaders().set("Content-Type", type);
                    exchange.getResponseHeaders().set("Content-Security-Policy",
                            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'");
                    exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                }
            } catch (Exception error) {
                try {
                    exchange.sendResponseHeaders(500, -1);
                } catch (Exception ignored) {
                }
                runtime.log.error("http.host_error",
                        Map.of("path", exchange.getRequestURI().getPath()), error);
            } finally {
                exchange.close();
            }
        });
        var lastTickMs = new AtomicLong(System.currentTimeMillis());
        var scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            var t = new Thread(r, "reliability-jobs");
            t.setDaemon(true);
            return t;
        });
        runtime.attachSchedulerHeartbeat(
                () -> !scheduler.isShutdown() && (System.currentTimeMillis() - lastTickMs.get()) <= 180_000L);
        scheduler.scheduleWithFixedDelay(() -> {
            try {
                lastTickMs.set(System.currentTimeMillis());
                runIsolated(runtime, lastTickMs, "expire", runtime.jobs::expire);
                runIsolated(runtime, lastTickMs, "dispatch", runtime.jobs::dispatch);
                if (runtime.wechat != null) {
                    runIsolated(runtime, lastTickMs, "wechat.sweep", () -> {
                        var result = runtime.wechat.sweep();
                        if (result.get("failures") > 0 || result.getOrDefault("abnormalRefunds", 0) > 0)
                            runtime.log.warn("job.wechat_reconcile.attention", new LinkedHashMap<>(result));
                    });
                }
                if (runtime.wechatShipping != null) {
                    runIsolated(runtime, lastTickMs, "wechatShipping.sweep", () -> {
                        var shipRes = runtime.wechatShipping.sweepScheduled();
                        if (shipRes.get("failed") > 0)
                            runtime.log.warn("job.wechat_shipping.attention", new LinkedHashMap<>(shipRes));
                    });
                }
            } catch (Throwable fatal) {
                runtime.log.error("job.scheduler_fatal", Map.of(), fatal);
            }
        }, 10, 30, TimeUnit.SECONDS);
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            server.stop(1);
            scheduler.shutdownNow();
            runtime.close();
        }));
        server.start();
        System.out.println("Local acceptance host listening on " + host + ":" + port + "; liveMode="
                + runtime.support.settings.liveMode());
    }
    private static void sendApiResponse(HttpExchange exchange, Response response, boolean forceClose)
            throws java.io.IOException {
        exchange.getResponseHeaders().set("Content-Type", response.contentType());
        response.headers().forEach((k, v) -> exchange.getResponseHeaders().set(k, v));
        if (forceClose) {
            exchange.getResponseHeaders().set("Connection", "close");
        }
        exchange.sendResponseHeaders(response.status(),
                response.status() == 204 ? -1 : response.body().length);
        if (response.status() != 204 && response.body().length > 0) {
            exchange.getResponseBody().write(response.body());
        }
    }

    private static void runIsolated(RuntimeWiring runtime, AtomicLong lastTickMs, String jobName, Runnable task) {
        try {
            JobProgress.run(task, () -> lastTickMs.set(System.currentTimeMillis()));
        } catch (RuntimeException e) {
            runtime.log.error("job.scheduled_failed", Map.of("job", jobName), e);
        } finally {
            lastTickMs.set(System.currentTimeMillis());
        }
    }
    public static Map<String, String> query(String raw) {
        var map = new LinkedHashMap<String, String>();
        if (raw == null)
            return map;
        for (String pair : raw.split("&")) {
            String[] p = pair.split("=", 2);
            String k = URLDecoder.decode(p[0], StandardCharsets.UTF_8);
            if (map.containsKey(k))
                throw new IllegalArgumentException("Duplicate query parameter");
            map.put(k, p.length == 2 ? URLDecoder.decode(p[1], StandardCharsets.UTF_8) : "");
        }
        return map;
    }
}
