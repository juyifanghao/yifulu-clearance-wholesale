package com.yifulu.market.trigger.http;

import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * 原生 Spring MVC HTTP 请求上下文属性常量与强类型读写辅助。
 * 在预检过滤器、参数解析器、控制器、异常处理与响应信封切面之间共享 {@code requestId}、{@code clientIp}、
 * 已鉴权 {@code Actor}、预检标记、请求耗时起点、日志状态与命令事务结论，避免二次解析与重复扣减限流配额。
 */
public final class RequestContext {
    public static final String REQUEST_ID = RequestContext.class.getName() + ".REQUEST_ID";
    public static final String CLIENT_IP = RequestContext.class.getName() + ".CLIENT_IP";
    public static final String ACTOR = RequestContext.class.getName() + ".ACTOR";
    public static final String ACTOR_ID_OVERRIDE = RequestContext.class.getName() + ".ACTOR_ID_OVERRIDE";
    public static final String PREFLIGHT_VERIFIED = RequestContext.class.getName() + ".PREFLIGHT_VERIFIED";
    public static final String COMMAND_OUTCOME_SUPPLIER = RequestContext.class.getName() + ".COMMAND_OUTCOME_SUPPLIER";
    public static final String COMMAND_ENDPOINT = RequestContext.class.getName() + ".COMMAND_ENDPOINT";
    public static final String START_NANOS = RequestContext.class.getName() + ".START_NANOS";
    public static final String ACCESS_LOG_SKIPPED = RequestContext.class.getName() + ".ACCESS_LOG_SKIPPED";
    public static final String ACCESS_LOG_HANDLED = RequestContext.class.getName() + ".ACCESS_LOG_HANDLED";

    private static final String HEADER_REQUEST_ID = "X-Request-Id";
    private static final String HEADER_AUTHORIZATION = "Authorization";
    private static final String BEARER_PREFIX = "Bearer ";

    private RequestContext() {
    }

    public static String getRequestId(HttpServletRequest request) {
        if (request == null) {
            return null;
        }
        Object attr = request.getAttribute(REQUEST_ID);
        return attr instanceof String s && !s.isBlank() ? s : null;
    }

    public static void setRequestId(HttpServletRequest request, String requestId) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(REQUEST_ID, requestId);
    }

    public static String resolveOrAssignRequestId(HttpServletRequest request) {
        Objects.requireNonNull(request, "request");
        String existing = getRequestId(request);
        if (existing != null) {
            return existing;
        }
        String resolved = resolveRequestIdHeader(request.getHeader(HEADER_REQUEST_ID));
        request.setAttribute(REQUEST_ID, resolved);
        return resolved;
    }

    public static String resolveRequestIdHeader(String incoming) {
        if (incoming != null) {
            String trimmed = incoming.strip();
            if (trimmed.length() >= 8 && trimmed.length() <= 64 && trimmed.matches("[A-Za-z0-9._-]+")) {
                return trimmed;
            }
        }
        return UUID.randomUUID().toString();
    }

    public static String getClientIp(HttpServletRequest request) {
        if (request == null) {
            return null;
        }
        Object attr = request.getAttribute(CLIENT_IP);
        return attr instanceof String s ? s : null;
    }

    public static String resolveClientIp(HttpServletRequest request) {
        if (request == null) {
            return "unknown";
        }
        String cached = getClientIp(request);
        return cached != null && !cached.isBlank() ? cached : request.getRemoteAddr();
    }

    public static void setClientIp(HttpServletRequest request, String clientIp) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(CLIENT_IP, clientIp);
    }

    public static Optional<Actor> getActor(HttpServletRequest request) {
        if (request == null) {
            return Optional.empty();
        }
        Object attr = request.getAttribute(ACTOR);
        return attr instanceof Actor actor ? Optional.of(actor) : Optional.empty();
    }

    public static void setActor(HttpServletRequest request, Actor actor) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(ACTOR, actor);
    }

    public static void setActorIdOverride(HttpServletRequest request, String actorId) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(ACTOR_ID_OVERRIDE, actorId);
    }

    public static String resolveActorId(HttpServletRequest request) {
        if (request == null) {
            return "anonymous";
        }
        Object override = request.getAttribute(ACTOR_ID_OVERRIDE);
        if (override instanceof String s && !s.isBlank()) {
            return s;
        }
        return getActor(request).map(Actor::userId).orElse("anonymous");
    }

    public static boolean isPreflightVerified(HttpServletRequest request) {
        if (request == null) {
            return false;
        }
        return Boolean.TRUE.equals(request.getAttribute(PREFLIGHT_VERIFIED));
    }

    public static void setPreflightVerified(HttpServletRequest request, boolean verified) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(PREFLIGHT_VERIFIED, verified);
    }

    public static void setCommandOutcomeSupplier(
            HttpServletRequest request, Supplier<CommandExecutionOutcome> outcomeSupplier) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(COMMAND_OUTCOME_SUPPLIER, outcomeSupplier);
    }

    public static void setCommandOutcome(HttpServletRequest request, CommandExecutionOutcome outcome) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(COMMAND_OUTCOME_SUPPLIER, (Supplier<CommandExecutionOutcome>) () -> outcome);
    }

    @SuppressWarnings("unchecked")
    public static CommandExecutionOutcome getCommandOutcome(HttpServletRequest request) {
        if (request == null) {
            return null;
        }
        Object attr = request.getAttribute(COMMAND_OUTCOME_SUPPLIER);
        if (attr instanceof Supplier<?> supplier) {
            Object value = ((Supplier<Object>) supplier).get();
            return value instanceof CommandExecutionOutcome outcome ? outcome : null;
        }
        if (attr instanceof CommandExecutionOutcome outcome) {
            return outcome;
        }
        return null;
    }

    public static boolean isCommandEndpoint(HttpServletRequest request) {
        if (request == null) {
            return false;
        }
        return Boolean.TRUE.equals(request.getAttribute(COMMAND_ENDPOINT));
    }

    public static void setCommandEndpoint(HttpServletRequest request, boolean commandEndpoint) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(COMMAND_ENDPOINT, commandEndpoint);
    }

    public static void setStartNanos(HttpServletRequest request, long startNanos) {
        Objects.requireNonNull(request, "request");
        request.setAttribute(START_NANOS, startNanos);
    }

    public static long getStartNanos(HttpServletRequest request) {
        if (request != null && request.getAttribute(START_NANOS) instanceof Long nanos) {
            return nanos;
        }
        return System.nanoTime();
    }

    public static void skipAccessLog(HttpServletRequest request) {
        if (request != null) {
            request.setAttribute(ACCESS_LOG_SKIPPED, Boolean.TRUE);
        }
    }

    public static boolean isAccessLogSkipped(HttpServletRequest request) {
        return request != null && Boolean.TRUE.equals(request.getAttribute(ACCESS_LOG_SKIPPED));
    }

    public static void markAccessLogHandled(HttpServletRequest request) {
        if (request != null) {
            request.setAttribute(ACCESS_LOG_HANDLED, Boolean.TRUE);
        }
    }

    public static boolean isAccessLogHandled(HttpServletRequest request) {
        return request != null && Boolean.TRUE.equals(request.getAttribute(ACCESS_LOG_HANDLED));
    }

    public static String extractBearerToken(HttpServletRequest request) {
        Objects.requireNonNull(request, "request");
        return extractBearerTokenHeader(request.getHeader(HEADER_AUTHORIZATION));
    }

    public static String extractBearerTokenHeader(String authorizationHeader) {
        if (authorizationHeader == null || !authorizationHeader.startsWith(BEARER_PREFIX)) {
            throw new BusinessException(CommonErrorCode.UNAUTHORIZED);
        }
        return authorizationHeader.substring(BEARER_PREFIX.length());
    }

    public static boolean isApiPath(String uri) {
        return uri != null && (uri.equals("/api") || uri.startsWith("/api/"));
    }

    public static Map<String, String> extractHeaders(HttpServletRequest servlet) {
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

    public static Map<String, String> parseQuery(String raw) {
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
}
