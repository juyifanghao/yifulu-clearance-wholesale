package com.yifulu.market.app.spring;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;
/** 与本地验收宿主相同的浏览器边界；TLS/HSTS和分布式限流仍由正式网关配置。 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public final class BrowserSecurityFilter extends OncePerRequestFilter {
    public static final String CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data: blob:; connect-src 'self'; "
            + "object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "same-origin");
        response.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
        String uri = request.getRequestURI();
        if (uri.startsWith("/api/") || uri.equals("/actuator") || uri.startsWith("/actuator/"))
            response.setHeader("Cache-Control", "no-store");
        chain.doFilter(request, response);
    }
}
