package com.yifulu.market.app.spring;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URI;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 与本地验收宿主相同的浏览器边界；TLS/HSTS 和分布式限流仍由正式网关配置。
 *
 * <p>默认保持严格 {@code default-src 'self'; script-src 'self'; object-src 'none'} XSS 防线；
 * 若配置了公开媒体 CDN 域名（{@code CDN_PUBLIC_ORIGIN} / {@code S3_PUBLIC_CDN_BASE_URL} / {@code S3_PUBLIC_BASE_URL}），
 * 仅提取严格校验通过的 {@code https://} 安全源追加至 {@code img-src}，绝不放宽任何脚本或默认源策略。
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public final class BrowserSecurityFilter extends OncePerRequestFilter {
    private static final List<String> PUBLIC_MEDIA_CDN_ENV_KEYS = List.of(
            "CDN_PUBLIC_ORIGIN",
            "S3_PUBLIC_CDN_BASE_URL",
            "S3_PUBLIC_BASE_URL");
    private static final List<String> S3_CONNECT_ENV_KEYS = List.of(
            "S3_ENDPOINT",
            "CDN_PUBLIC_ORIGIN",
            "S3_PUBLIC_CDN_BASE_URL",
            "S3_PUBLIC_BASE_URL");

    public static final String CONTENT_SECURITY_POLICY = buildContentSecurityPolicy(List.of(), List.of());

    private final String contentSecurityPolicy;

    public BrowserSecurityFilter() {
        this.contentSecurityPolicy = CONTENT_SECURITY_POLICY;
    }

    @Autowired
    public BrowserSecurityFilter(Environment environment) {
        this(resolveContentSecurityPolicy(MarketConfiguration.resolveEnvironment(environment)));
    }

    public BrowserSecurityFilter(Map<String, String> env) {
        this(resolveContentSecurityPolicy(env));
    }

    private BrowserSecurityFilter(String contentSecurityPolicy) {
        this.contentSecurityPolicy = contentSecurityPolicy;
    }

    public String contentSecurityPolicy() {
        return contentSecurityPolicy;
    }

    public static String resolveContentSecurityPolicy(Map<String, String> env) {
        if (env == null || env.isEmpty()) {
            return CONTENT_SECURITY_POLICY;
        }
        Set<String> imgOrigins = new LinkedHashSet<>();
        for (String key : PUBLIC_MEDIA_CDN_ENV_KEYS) {
            extractSafeHttpsOrigin(env.get(key)).ifPresent(imgOrigins::add);
        }
        Set<String> connectOrigins = new LinkedHashSet<>();
        for (String key : S3_CONNECT_ENV_KEYS) {
            extractSafeHttpsOrigin(env.get(key)).ifPresent(connectOrigins::add);
        }
        boolean pathStyle = Boolean.parseBoolean(env.getOrDefault("S3_PATH_STYLE_ACCESS", "false"));
        if (!pathStyle) {
            extractSafeBucketVirtualHostOrigin(env.get("S3_ENDPOINT"), env.get("S3_PRIVATE_BUCKET"))
                    .ifPresent(connectOrigins::add);
            extractSafeBucketVirtualHostOrigin(env.get("S3_ENDPOINT"), env.get("S3_PUBLIC_BUCKET"))
                    .ifPresent(connectOrigins::add);
        }
        return buildContentSecurityPolicy(imgOrigins, connectOrigins);
    }

    public static String buildContentSecurityPolicy(Iterable<String> rawOrigins) {
        return buildContentSecurityPolicy(rawOrigins, List.of());
    }

    public static String buildContentSecurityPolicy(
            Iterable<String> rawImgOrigins, Iterable<String> rawConnectOrigins) {
        Set<String> safeImgOrigins = new LinkedHashSet<>();
        if (rawImgOrigins != null) {
            for (String raw : rawImgOrigins) {
                extractSafeHttpsOrigin(raw).ifPresent(safeImgOrigins::add);
            }
        }
        Set<String> safeConnectOrigins = new LinkedHashSet<>();
        if (rawConnectOrigins != null) {
            for (String raw : rawConnectOrigins) {
                extractSafeHttpsOrigin(raw).ifPresent(safeConnectOrigins::add);
            }
        }
        String imgSrc = safeImgOrigins.isEmpty()
                ? "'self' data: blob:"
                : "'self' data: blob: " + String.join(" ", safeImgOrigins);
        String connectSrc = safeConnectOrigins.isEmpty()
                ? "'self'"
                : "'self' " + String.join(" ", safeConnectOrigins);
        return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                + "img-src " + imgSrc + "; connect-src " + connectSrc + "; "
                + "object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
    }

    private static Optional<String> extractSafeBucketVirtualHostOrigin(String rawEndpoint, String rawBucket) {
        if (rawEndpoint == null || rawEndpoint.isBlank() || rawBucket == null || rawBucket.isBlank()) {
            return Optional.empty();
        }
        String bucket = rawBucket.strip().toLowerCase(Locale.ROOT);
        if (!bucket.matches("^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")) {
            return Optional.empty();
        }
        Optional<String> endpointOrigin = extractSafeHttpsOrigin(rawEndpoint);
        if (endpointOrigin.isEmpty()) {
            return Optional.empty();
        }
        URI uri = URI.create(endpointOrigin.get());
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            return Optional.empty();
        }
        int port = uri.getPort();
        String portSuffix = port > 0 && port != 443 ? ":" + port : "";
        return extractSafeHttpsOrigin("https://" + bucket + "." + host + portSuffix);
    }

    /** 严格提取安全的 {@code https://host[:port]} 源；拒绝非 HTTPS、通配符、空白、控制字符、分号与凭据嵌入。 */
    public static Optional<String> extractSafeHttpsOrigin(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return Optional.empty();
        }
        String trimmed = rawUrl.strip();
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (Character.isISOControl(ch) || Character.isWhitespace(ch)
                    || ch == ';' || ch == '\'' || ch == '"' || ch == '*' || ch == ',') {
                return Optional.empty();
            }
        }
        URI uri;
        try {
            uri = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            return Optional.empty();
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!"https".equals(scheme)) {
            return Optional.empty();
        }
        String host = uri.getHost();
        if (host == null || host.isBlank() || uri.getRawUserInfo() != null) {
            return Optional.empty();
        }
        int port = uri.getPort();
        if (port < -1 || port == 0 || port > 65535) {
            return Optional.empty();
        }
        String normalizedHost = host.toLowerCase(Locale.ROOT);
        String origin = (port == -1 || port == 443)
                ? "https://" + normalizedHost
                : "https://" + normalizedHost + ":" + port;
        return Optional.of(origin);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "same-origin");
        response.setHeader("Content-Security-Policy", contentSecurityPolicy);
        String uri = request.getRequestURI();
        if ((uri.startsWith("/api/") && !isPublicMediaRequest(request, uri))
                || uri.equals("/actuator")
                || uri.startsWith("/actuator/"))
            response.setHeader("Cache-Control", "no-store");
        chain.doFilter(request, response);
    }

    private static boolean isPublicMediaRequest(HttpServletRequest request, String uri) {
        String method = request.getMethod();
        return ("GET".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method))
                && isPublicMediaPath(uri);
    }

    private static boolean isPublicMediaPath(String uri) {
        if (uri == null) {
            return false;
        }
        if (uri.startsWith("/api/media/")) {
            int firstEnd = uri.indexOf('/', "/api/media/".length());
            return firstEnd > "/api/media/".length()
                    && firstEnd < uri.length() - 1
                    && uri.indexOf('/', firstEnd + 1) < 0;
        }
        if (uri.startsWith("/api/shops/") && uri.endsWith("/logo")) {
            int middleStart = "/api/shops/".length();
            int middleEnd = uri.length() - "/logo".length();
            return middleEnd > middleStart && uri.indexOf('/', middleStart) == middleEnd;
        }
        return false;
    }
}
