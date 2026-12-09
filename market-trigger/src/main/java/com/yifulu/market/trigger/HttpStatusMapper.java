package com.yifulu.market.trigger;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.cases.CaseErrorCodeBootstrap;
import com.yifulu.market.cases.CommandExecutionOutcome;
import com.yifulu.market.cases.TxOutcome;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * HTTP 状态码映射、路由分类与标准 JSON 响应信封构造器（无框架纯 JDK）。
 */
public final class HttpStatusMapper {
    public static final int DEFAULT_MAX_BODY_BYTES = 262_144;
    public static final int RECONCILE_MAX_BODY_BYTES = 2 * 1024 * 1024;
    public static final int UPLOAD_MAX_BODY_BYTES = 4_000_000;

    private static final Map<String, String> JSON_SECURITY_HEADERS = Map.of(
            "Cache-Control", "no-store",
            "X-Content-Type-Options", "nosniff");

    static {
        CaseErrorCodeBootstrap.ensureRegistered();
        ErrorCodeRegistry.register(TransportErrorCode.values());
    }

    private HttpStatusMapper() {
    }

    public static boolean isUploadRoute(String method, String path) {
        return "POST".equalsIgnoreCase(method) && "/api/commands/evidence.upload".equals(path);
    }

    public static boolean isReconcileRoute(String method, String path) {
        return "POST".equalsIgnoreCase(method) && "/api/commands/finance.reconcile".equals(path);
    }

    public static int maxBodyBytes(String method, String path) {
        if (isUploadRoute(method, path)) {
            return UPLOAD_MAX_BODY_BYTES;
        }
        if (isReconcileRoute(method, path)) {
            return RECONCILE_MAX_BODY_BYTES;
        }
        return DEFAULT_MAX_BODY_BYTES;
    }

    public static boolean isCommandWriteRoute(String method, String path) {
        return "POST".equals(method) && path != null && (path.startsWith("/api/commands/")
                || "/api/wechat/refund-abnormal-resolve".equals(path)
                || "/api/waybills/issue".equals(path));
    }

    static boolean exceedsUtf8Bytes(String body, int maxBytes) {
        if (body == null) {
            return false;
        }
        if (body.length() > maxBytes) {
            return true;
        }
        if (body.length() <= maxBytes / 4) {
            return false;
        }
        return body.getBytes(StandardCharsets.UTF_8).length > maxBytes;
    }

    static String resolveRequestId(Request request) {
        return resolveRequestId(request.headers());
    }

    static String resolveRequestId(Map<String, String> headers) {
        if (headers != null) {
            String incoming = headers.get("x-request-id");
            if (incoming != null) {
                String trimmed = incoming.strip();
                if (trimmed.length() >= 8 && trimmed.length() <= 64 && trimmed.matches("[A-Za-z0-9._-]+")) {
                    return trimmed;
                }
            }
        }
        return UUID.randomUUID().toString();
    }

    static String bearerToken(Request request) {
        return bearerToken(request.headers());
    }

    static String bearerToken(Map<String, String> headers) {
        Map<String, String> safeHeaders = headers == null ? Map.of() : headers;
        String auth = safeHeaders.getOrDefault("authorization", "");
        if (!auth.startsWith("Bearer ")) {
            throw new BusinessException(CommonErrorCode.UNAUTHORIZED);
        }
        return auth.substring(7);
    }

    static Response withRequestId(Response response, String requestId) {
        var headers = new LinkedHashMap<String, String>(response.headers());
        headers.put("X-Request-Id", requestId);
        return new Response(response.status(), response.contentType(), response.body(),
                Collections.unmodifiableMap(headers));
    }

    public static long elapsedMillis(long startNanos) {
        return Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
    }

    static Response ok(Codec codec, HttpData value, String requestId) {
        return json(codec, 200, HttpEnvelope.success(requestId, value));
    }

    static Response ok(Codec codec, SpecialContract endpoint, Object source, String requestId) {
        return ok(codec, endpoint.response, source, requestId);
    }

    static Response ok(Codec codec, ResponseShape shape, Object source, String requestId) {
        return json(codec, 200, HttpEnvelope.project(requestId, shape, source));
    }

    static Response okCommand(Codec codec, HttpData value, String requestId,
            CommandExecutionOutcome outcome) {
        var resolved = outcome != null && outcome.txOutcome() == TxOutcome.COMMITTED
                ? outcome
                : CommandExecutionOutcome.committed(false);
        return json(codec, 200,
                HttpEnvelope.commandSuccess(requestId, value, resolved.txOutcome().name(), resolved.replayed()));
    }

    static Response okCommand(Codec codec, SpecialContract endpoint, Object source, String requestId,
            CommandExecutionOutcome outcome) {
        var resolved = outcome != null && outcome.txOutcome() == TxOutcome.COMMITTED
                ? outcome
                : CommandExecutionOutcome.committed(false);
        return json(codec, 200, HttpEnvelope.commandProject(requestId, endpoint.response, source,
                resolved.txOutcome().name(), resolved.replayed()));
    }

    static Response error(Codec codec, int status, String code, String requestId) {
        return json(codec, status, HttpEnvelope.error(requestId, code));
    }

    static Response commandError(Codec codec, int status, String code, String requestId, String txOutcome) {
        return json(codec, status, HttpEnvelope.commandError(requestId, code, txOutcome));
    }

    static Response json(Codec codec, int status, HttpEnvelope envelope) {
        return new Response(status, "application/json; charset=utf-8", envelope.encode(codec), JSON_SECURITY_HEADERS);
    }

    public static int httpStatus(BusinessException failure) {
        if (failure == null) {
            return 422;
        }
        Optional<ErrorCode> registered = failure.errorCode();
        if (registered.isPresent()) {
            return categoryStatus(registered.get().category());
        }
        return httpStatus(failure.code());
    }

    public static int httpStatus(String errorCode) {
        if (errorCode == null || errorCode.isBlank()) {
            return 422;
        }
        Optional<ErrorCode> registered = ErrorCodeRegistry.find(errorCode);
        if (registered.isPresent()) {
            return categoryStatus(registered.get().category());
        }
        return businessStatus(errorCode);
    }

    static int businessStatus(String code) {
        if (code == null || code.isBlank()) {
            return 422;
        }
        Optional<ErrorCode> registered = ErrorCodeRegistry.find(code);
        if (registered.isPresent()) {
            ErrorCategory category = registered.get().category();
            if (category == ErrorCategory.BAD_REQUEST
                    || category == ErrorCategory.PAYLOAD_TOO_LARGE
                    || category == ErrorCategory.INTERNAL) {
                return 422;
            }
            return categoryStatus(category);
        }
        return 422;
    }

    private static int categoryStatus(ErrorCategory category) {
        return switch (category) {
            case BAD_REQUEST -> 400;
            case UNAUTHORIZED -> 401;
            case FORBIDDEN -> 403;
            case NOT_FOUND -> 404;
            case CONFLICT -> 409;
            case PAYLOAD_TOO_LARGE -> 413;
            case UNPROCESSABLE -> 422;
            case RATE_LIMITED -> 429;
            case SERVICE_UNAVAILABLE -> 503;
            case INTERNAL -> 500;
        };
    }
}
