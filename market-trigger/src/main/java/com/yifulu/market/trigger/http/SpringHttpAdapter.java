package com.yifulu.market.trigger.http;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.TrustedProxyResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;

/**
 * Spring MVC 与无框架 {@link ApiRouter} 执行内核之间的共享 HTTP 适配层：
 * 统一负责请求头归一化、可信代理 IP 解析、有界请求体读取、上下文复用及 {@link ResponseEntity} 映射。
 */
@Component
public class SpringHttpAdapter {
    static final String PREFLIGHT_CONTEXT_ATTR = SpringHttpAdapter.class.getName() + ".PREFLIGHT_CONTEXT";

    record PreflightContext(
            String method,
            String path,
            Map<String, String> query,
            Map<String, String> headers,
            String body,
            String clientIp,
            boolean preflightedRoute) {
        Request toTransportRequest() {
            return new Request(method, path, query, headers, body, clientIp);
        }
    }

    private final ApiRouter router;
    private final TrustedProxyResolver proxyResolver;

    public SpringHttpAdapter(ApiRouter router, TrustedProxyResolver proxyResolver) {
        this.router = router;
        this.proxyResolver = proxyResolver;
    }

    public ResponseEntity<byte[]> executePublic(HttpServletRequest servlet, ApiRouter.RouteOperation operation)
            throws IOException {
        return executeInternal(servlet, (req, preflighted) -> router.execute(req, preflighted, operation));
    }

    public ResponseEntity<byte[]> executeAuthenticated(
            HttpServletRequest servlet, ApiRouter.AuthenticatedOperation operation) throws IOException {
        return executeInternal(servlet, (req, preflighted) -> router.executeAuthenticated(req, preflighted, operation));
    }

    public ResponseEntity<byte[]> notFound(HttpServletRequest servlet) {
        var headers = extractHeaders(servlet);
        String clientIp = proxyResolver.resolveClientIp(servlet.getRemoteAddr(), headers);
        return toResponseEntity(router.notFound(servlet.getMethod(), servlet.getRequestURI(), headers, clientIp),
                false);
    }

    public ResponseEntity<byte[]> internalError(HttpServletRequest servlet, Throwable unexpected) {
        var headers = extractHeaders(servlet);
        String clientIp = proxyResolver.resolveClientIp(servlet.getRemoteAddr(), headers);
        return toResponseEntity(
                router.internalError(servlet.getMethod(), servlet.getRequestURI(), headers, clientIp, unexpected),
                false);
    }

    @FunctionalInterface
    private interface DispatchInvoker {
        Response invoke(Request request, boolean preflightedRoute);
    }

    private ResponseEntity<byte[]> executeInternal(HttpServletRequest servlet, DispatchInvoker invoker)
            throws IOException {
        Object attr = servlet.getAttribute(PREFLIGHT_CONTEXT_ATTR);
        if (attr instanceof PreflightContext ctx) {
            return toResponseEntity(invoker.invoke(ctx.toTransportRequest(), ctx.preflightedRoute()), false);
        }
        String method = servlet.getMethod();
        String path = servlet.getRequestURI();
        var headers = extractHeaders(servlet);
        String clientIp = proxyResolver.resolveClientIp(servlet.getRemoteAddr(), headers);

        var preflightRejected = router.preflight(method, path, headers, servlet.getContentLengthLong(), clientIp);
        if (preflightRejected.isPresent()) {
            return toResponseEntity(preflightRejected.get(), true);
        }

        Map<String, String> query;
        try {
            query = parseQuery(servlet.getQueryString());
        } catch (IllegalArgumentException ex) {
            return toResponseEntity(router.invalidRequest(method, path, headers, clientIp), true);
        }

        boolean preflightedRoute = ApiRouter.isUploadRoute(method, path) || ApiRouter.isReconcileRoute(method, path);
        int maxBytes = ApiRouter.maxBodyBytes(method, path);
        byte[] body = servlet.getInputStream().readNBytes(maxBytes + 1);
        if (body.length > maxBytes) {
            return toResponseEntity(router.payloadTooLarge(method, path, headers, clientIp), true);
        }

        var request = new Request(method, path, query, headers, new String(body, StandardCharsets.UTF_8), clientIp);
        return toResponseEntity(invoker.invoke(request, preflightedRoute), false);
    }

    static boolean isApiPath(String uri) {
        return uri != null && (uri.equals("/api") || uri.startsWith("/api/"));
    }

    static Map<String, String> extractHeaders(HttpServletRequest servlet) {
        var headers = new TreeMap<String, String>();
        var names = servlet.getHeaderNames();
        if (names == null) {
            return headers;
        }
        while (names.hasMoreElements()) {
            String name = names.nextElement();
            String lk = name.toLowerCase(Locale.ROOT);
            if ("x-forwarded-for".equals(lk)) {
                headers.put(lk, String.join(", ", Collections.list(servlet.getHeaders(name))));
            } else {
                headers.put(lk, servlet.getHeader(name));
            }
        }
        return headers;
    }

    static Map<String, String> parseQuery(String raw) {
        var map = new LinkedHashMap<String, String>();
        if (raw == null || raw.isEmpty()) {
            return map;
        }
        for (String pair : raw.split("&")) {
            String[] p = pair.split("=", 2);
            String k = URLDecoder.decode(p[0], StandardCharsets.UTF_8);
            if (map.containsKey(k)) {
                throw new IllegalArgumentException("Duplicate query parameter");
            }
            map.put(k, p.length == 2 ? URLDecoder.decode(p[1], StandardCharsets.UTF_8) : "");
        }
        return map;
    }

    static ResponseEntity<byte[]> toResponseEntity(Response response, boolean forceClose) {
        var result = ResponseEntity.status(response.status())
                .contentType(MediaType.parseMediaType(response.contentType()));
        response.headers().forEach(result::header);
        if (forceClose) {
            result.header(HttpHeaders.CONNECTION, "close");
        }
        return result.body(response.body());
    }
}
