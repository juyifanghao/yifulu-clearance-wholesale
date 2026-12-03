package com.yifulu.market.app.spring;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.app.LocalServer;
import com.yifulu.market.app.RuntimeWiring;
import java.util.Collections;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import com.yifulu.market.trigger.ApiRouter;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

@RestController
public class MarketController {
    private final RuntimeWiring runtime;

    public MarketController(RuntimeWiring runtime) {
        this.runtime = runtime;
    }

    @RequestMapping("/api/**")
    public ResponseEntity<byte[]> handle(HttpServletRequest servlet) throws IOException {
        String method = servlet.getMethod();
        String path = servlet.getRequestURI();
        var headers = extractHeaders(servlet);
        String clientIp = runtime.proxyResolver.resolveClientIp(servlet.getRemoteAddr(), headers);

        var preflightRejected = runtime.router.preflight(method, path, headers, servlet.getContentLengthLong(),
                clientIp);
        if (preflightRejected.isPresent()) {
            return toResponseEntity(preflightRejected.get(), true);
        }

        Map<String, String> query;
        try {
            query = LocalServer.query(servlet.getQueryString());
        } catch (IllegalArgumentException e) {
            return toResponseEntity(runtime.router.invalidRequest(method, path, headers, clientIp), true);
        }

        boolean preflightedRoute = ApiRouter.isUploadRoute(method, path) || ApiRouter.isReconcileRoute(method, path);
        int maxBytes = ApiRouter.maxBodyBytes(method, path);
        byte[] body = servlet.getInputStream().readNBytes(maxBytes + 1);
        if (body.length > maxBytes) {
            return toResponseEntity(runtime.router.payloadTooLarge(method, path, headers, clientIp), true);
        }

        var response = runtime.router.handle(
                new Request(method, path, query, headers, new String(body, StandardCharsets.UTF_8), clientIp),
                preflightedRoute);
        return toResponseEntity(response, false);
    }

    private static Map<String, String> extractHeaders(HttpServletRequest servlet) {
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

    private static ResponseEntity<byte[]> toResponseEntity(Response response, boolean forceClose) {
        var result = ResponseEntity.status(response.status())
                .contentType(MediaType.parseMediaType(response.contentType()));
        response.headers().forEach(result::header);
        if (forceClose) {
            result.header(HttpHeaders.CONNECTION, "close");
        }
        return result.body(response.body());
    }
}
