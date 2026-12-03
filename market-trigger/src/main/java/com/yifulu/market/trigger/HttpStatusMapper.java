package com.yifulu.market.trigger;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * HTTP 状态码映射、路由分类与标准 JSON 响应信封构造器（无框架纯 JDK）。
 */
final class HttpStatusMapper {
    static final int DEFAULT_MAX_BODY_BYTES = 262_144;
    static final int RECONCILE_MAX_BODY_BYTES = 2 * 1024 * 1024;
    static final int UPLOAD_MAX_BODY_BYTES = 4_000_000;

    private static final Map<String, String> JSON_SECURITY_HEADERS = Map.of(
            "Cache-Control", "no-store",
            "X-Content-Type-Options", "nosniff");

    private HttpStatusMapper() {
    }

    static boolean isUploadRoute(String method, String path) {
        return "POST".equalsIgnoreCase(method) && "/api/commands/evidence.upload".equals(path);
    }

    static boolean isReconcileRoute(String method, String path) {
        return "POST".equalsIgnoreCase(method) && "/api/commands/finance.reconcile".equals(path);
    }

    static int maxBodyBytes(String method, String path) {
        if (isUploadRoute(method, path)) {
            return UPLOAD_MAX_BODY_BYTES;
        }
        if (isReconcileRoute(method, path)) {
            return RECONCILE_MAX_BODY_BYTES;
        }
        return DEFAULT_MAX_BODY_BYTES;
    }

    static boolean isCommandWriteRoute(String method, String path) {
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
            throw new BusinessException("UNAUTHORIZED");
        }
        return auth.substring(7);
    }

    static Response withRequestId(Response response, String requestId) {
        var headers = new LinkedHashMap<String, String>(response.headers());
        headers.put("X-Request-Id", requestId);
        return new Response(response.status(), response.contentType(), response.body(),
                Collections.unmodifiableMap(headers));
    }

    static long elapsedMillis(long startNanos) {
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
            CaseSupport.CommandExecutionOutcome outcome) {
        var resolved = outcome != null && outcome.txOutcome() == CaseSupport.TxOutcome.COMMITTED
                ? outcome
                : CaseSupport.CommandExecutionOutcome.committed(false);
        return json(codec, 200,
                HttpEnvelope.commandSuccess(requestId, value, resolved.txOutcome().name(), resolved.replayed()));
    }

    static Response okCommand(Codec codec, SpecialContract endpoint, Object source, String requestId,
            CaseSupport.CommandExecutionOutcome outcome) {
        var resolved = outcome != null && outcome.txOutcome() == CaseSupport.TxOutcome.COMMITTED
                ? outcome
                : CaseSupport.CommandExecutionOutcome.committed(false);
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

    static int httpStatus(String errorCode) {
        if (errorCode == null || errorCode.isBlank()) {
            return 422;
        }
        if ("INVALID_REQUEST".equals(errorCode)) {
            return 400;
        }
        if ("REQUEST_TOO_LARGE".equals(errorCode)) {
            return 413;
        }
        if ("INTERNAL_ERROR".equals(errorCode)) {
            return 500;
        }
        return businessStatus(errorCode);
    }

    static int businessStatus(String code) {
        if (code == null || code.isBlank()) {
            return 422;
        }
        if (code.startsWith("UNKNOWN_FIELD")
                || code.startsWith("INVALID_RECORD_")
                || code.startsWith("INVALID_ENUM_")) {
            return 422;
        }
        if ("RATE_LIMITED".equals(code)) {
            return 429;
        }
        if ("UNAUTHORIZED".equals(code) || "INVALID_CREDENTIALS".equals(code)) {
            return 401;
        }
        if ("NOT_FOUND".equals(code)) {
            return 404;
        }
        if (code.contains("FORBIDDEN") || "MAKER_CHECKER_REQUIRED".equals(code) || "ACCOUNT_DISABLED".equals(code)
                || "SUPPLIER_DISABLED".equals(code) || "PC_STOREFRONT_DISABLED".equals(code)) {
            return 403;
        }
        if (code.contains("CONFLICT") || code.contains("REPREVIEW") || "OUT_OF_STOCK".equals(code)
                || "IDEMPOTENCY_CONFLICT".equals(code) || "ACCOUNT_HAS_ACTIVE_OBLIGATIONS".equals(code)
                || "LAST_ADMIN_CANNOT_BE_REMOVED".equals(code)
                || "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE".equals(code)) {
            return 409;
        }
        if (code.endsWith("NOT_CONFIGURED") || "PAYMENT_CHANNEL_NOT_ENABLED".equals(code)) {
            return 503;
        }
        return 422;
    }
}
