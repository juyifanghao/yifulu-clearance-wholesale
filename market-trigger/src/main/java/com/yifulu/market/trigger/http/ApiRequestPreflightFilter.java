package com.yifulu.market.trigger.http;

import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.trigger.ApiRouter;
import com.yifulu.market.trigger.TrustedProxyResolver;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * {@code /api/**} 请求预检过滤器：
 * 在 Spring MVC 路由分发及任何请求体字节读取前执行 Content-Length 校验、上传/大账单对账前置鉴权与限流、
 * 查询参数去重与有界字节流读取；任一预检拒绝均立即返回 {@code Connection: close} 且零字节触碰输入流。
 */
@Component
public final class ApiRequestPreflightFilter extends OncePerRequestFilter {
    private final ApiRouter router;
    private final TrustedProxyResolver proxyResolver;

    public ApiRequestPreflightFilter(ApiRouter router, TrustedProxyResolver proxyResolver) {
        this.router = router;
        this.proxyResolver = proxyResolver;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !SpringHttpAdapter.isApiPath(request.getRequestURI());
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        String method = request.getMethod();
        String path = request.getRequestURI();
        Map<String, String> headers = SpringHttpAdapter.extractHeaders(request);
        String clientIp = proxyResolver.resolveClientIp(request.getRemoteAddr(), headers);

        var preflightRejected = router.preflight(method, path, headers, request.getContentLengthLong(), clientIp);
        if (preflightRejected.isPresent()) {
            writeRejected(response, preflightRejected.get());
            return;
        }

        Map<String, String> query;
        try {
            query = SpringHttpAdapter.parseQuery(request.getQueryString());
        } catch (IllegalArgumentException ex) {
            writeRejected(response, router.invalidRequest(method, path, headers, clientIp));
            return;
        }

        boolean preflightedRoute = ApiRouter.isUploadRoute(method, path) || ApiRouter.isReconcileRoute(method, path);
        int maxBytes = ApiRouter.maxBodyBytes(method, path);
        byte[] body = request.getInputStream().readNBytes(maxBytes + 1);
        if (body.length > maxBytes) {
            writeRejected(response, router.payloadTooLarge(method, path, headers, clientIp));
            return;
        }

        var context = new SpringHttpAdapter.PreflightContext(
                method, path, query, headers, new String(body, StandardCharsets.UTF_8), clientIp, preflightedRoute);
        request.setAttribute(SpringHttpAdapter.PREFLIGHT_CONTEXT_ATTR, context);
        filterChain.doFilter(request, response);
    }

    private static void writeRejected(HttpServletResponse servletResponse, Response rejected) throws IOException {
        servletResponse.setStatus(rejected.status());
        servletResponse.setContentType(rejected.contentType());
        rejected.headers().forEach(servletResponse::setHeader);
        servletResponse.setHeader(HttpHeaders.CONNECTION, "close");
        byte[] body = rejected.body();
        if (body != null && body.length > 0) {
            servletResponse.setContentLength(body.length);
            servletResponse.getOutputStream().write(body);
        }
    }
}
