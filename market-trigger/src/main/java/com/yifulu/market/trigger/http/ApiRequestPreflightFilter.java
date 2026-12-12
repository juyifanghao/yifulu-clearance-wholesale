package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.common.ApiCommandErrorResponseDTO;
import com.yifulu.market.api.dto.common.ApiErrorResponseDTO;
import com.yifulu.market.api.dto.common.HttpData;
import com.yifulu.market.cases.shared.DefaultCommandKernel;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.payment.ReconciliationCases;
import com.yifulu.market.cases.shared.TxOutcome;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.HttpStatusMapper;
import com.yifulu.market.trigger.TransportErrorCode;
import com.yifulu.market.trigger.TrustedProxyResolver;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.DatabaseRetryableConflict;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * {@code /api/**} 原生请求预检与命令事务作用域过滤器：
 * <ol>
 *   <li>在任何请求体字节读取前执行公开入口（{@code /api/auth/**}、{@code /api/supplier-api/**}）可信 IP 前置限流、
 *       {@code Content-Length} 三档上限校验（默认 256KB、对账 2MB、上传 4MB）、
 *       上传/对账前置 Bearer 鉴权/RBAC/限流与查询参数重复键校验；任一预检拒绝均返回 {@code Connection: close} 且零字节触碰流。</li>
 *   <li>将通过预检的有界请求体封装为 {@link BoundedHttpServletRequestWrapper} 传递给 {@code DispatcherServlet}，
 *       并写入 {@link RequestContext}（{@code requestId}/{@code clientIp}/{@code actor}/{@code preflightVerified}）。</li>
 *   <li>在 {@link DefaultCommandKernel#openCommandOutcomeScope()} 中执行后续处理链并输出统一 {@code http.request} 结构化访问日志（{@code /api/health} 除外）。</li>
 * </ol>
 */
@Component
public final class ApiRequestPreflightFilter extends OncePerRequestFilter {
    private static final String JSON_UTF8_CONTENT_TYPE = "application/json; charset=utf-8";

    private final ReadOnlyCaseRuntime runtime;
    private final IdentityCases identity;
    private final ReconciliationCases reconciliation;
    private final ApiRateLimiters rateLimiters;
    private final TrustedProxyResolver proxyResolver;

    public ApiRequestPreflightFilter(
            ReadOnlyCaseRuntime runtime,
            IdentityCases identity,
            ReconciliationCases reconciliation,
            ApiRateLimiters rateLimiters,
            TrustedProxyResolver proxyResolver) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.identity = Objects.requireNonNull(identity, "identity");
        this.reconciliation = Objects.requireNonNull(reconciliation, "reconciliation");
        this.rateLimiters = Objects.requireNonNull(rateLimiters, "rateLimiters");
        this.proxyResolver = Objects.requireNonNull(proxyResolver, "proxyResolver");
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !RequestContext.isApiPath(request.getRequestURI());
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        long startNanos = System.nanoTime();
        String method = request.getMethod();
        String path = request.getRequestURI();
        Map<String, String> headers = RequestContext.extractHeaders(request);
        String requestId = RequestContext.resolveOrAssignRequestId(request);
        String clientIp = proxyResolver.resolveClientIp(request.getRemoteAddr(), headers);
        boolean commandWrite = HttpStatusMapper.isCommandWriteRoute(method, path);

        RequestContext.setClientIp(request, clientIp);
        RequestContext.setStartNanos(request, startNanos);
        RequestContext.setCommandEndpoint(request, commandWrite);

        if (HttpStatusMapper.isAuthRoute(path)) {
            if (!preflightAuthRateLimit(request, response, method, path, clientIp, requestId, commandWrite,
                    startNanos)) {
                return;
            }
        } else if (HttpStatusMapper.isSupplierApiRoute(path)) {
            if (!preflightSupplierApiRateLimit(request, response, method, path, headers, clientIp, requestId,
                    commandWrite, startNanos)) {
                return;
            }
        }

        int maxBytes = HttpStatusMapper.maxBodyBytes(method, path);
        if (!validateDeclaredContentLength(request, response, method, path, headers, requestId, commandWrite,
                maxBytes, startNanos)) {
            return;
        }

        if (HttpStatusMapper.isUploadRoute(method, path)) {
            if (!preflightUpload(request, response, method, path, headers, clientIp, requestId, startNanos)) {
                return;
            }
        } else if (HttpStatusMapper.isReconcileRoute(method, path)) {
            if (!preflightReconcile(request, response, method, path, headers, clientIp, requestId, startNanos)) {
                return;
            }
        }

        try {
            RequestContext.parseQuery(request.getQueryString());
        } catch (IllegalArgumentException ex) {
            logAndReject(response, method, path, requestId, RequestContext.resolveActorId(request), commandWrite,
                    400, TransportErrorCode.INVALID_REQUEST.code(), "http.invalid_request", startNanos);
            return;
        }

        HttpServletRequest downstreamRequest;
        if (HttpStatusMapper.isMultipartEvidenceUploadRoute(method, path)
                && isMultipartContentType(request.getContentType())) {
            downstreamRequest = request;
        } else {
            byte[] body = request.getInputStream().readNBytes(maxBytes + 1);
            if (body.length > maxBytes) {
                logAndReject(response, method, path, requestId, RequestContext.resolveActorId(request), commandWrite,
                        413, TransportErrorCode.REQUEST_TOO_LARGE.code(), "http.payload_too_large", startNanos);
                return;
            }
            downstreamRequest = new BoundedHttpServletRequestWrapper(request, body);
        }

        response.setHeader("X-Request-Id", requestId);
        try (var txScope = DefaultCommandKernel.openCommandOutcomeScope()) {
            RequestContext.setCommandOutcomeSupplier(downstreamRequest, txScope::outcome);
            filterChain.doFilter(downstreamRequest, response);
            if (!RequestContext.isAccessLogHandled(downstreamRequest)
                    && !RequestContext.isAccessLogSkipped(downstreamRequest)) {
                int status = response.getStatus();
                String code = status >= 400 ? "HTTP_" + status : "OK";
                runtime.log().info("http.request", requestFields(
                        requestId, method, path, RequestContext.resolveActorId(downstreamRequest), status, code,
                        startNanos));
            }
        }
    }

    private static boolean isMultipartContentType(String contentType) {
        return contentType != null
                && contentType.strip().regionMatches(true, 0, "multipart/", 0, "multipart/".length());
    }

    private boolean validateDeclaredContentLength(
            HttpServletRequest request,
            HttpServletResponse response,
            String method,
            String path,
            Map<String, String> headers,
            String requestId,
            boolean commandWrite,
            int maxBytes,
            long startNanos) throws IOException {
        String rawContentLength = headers.get("content-length");
        if (rawContentLength != null && !rawContentLength.isBlank()) {
            String trimmed = rawContentLength.strip();
            try {
                long parsed = Long.parseLong(trimmed);
                if (parsed < 0) {
                    logAndReject(response, method, path, requestId, "anonymous", commandWrite,
                            400, TransportErrorCode.INVALID_REQUEST.code(), "http.invalid_request", startNanos);
                    return false;
                }
                if (parsed > maxBytes) {
                    logAndReject(response, method, path, requestId, "anonymous", commandWrite,
                            413, TransportErrorCode.REQUEST_TOO_LARGE.code(), "http.payload_too_large", startNanos);
                    return false;
                }
            } catch (NumberFormatException ex) {
                if (trimmed.matches("\\+?\\d+")) {
                    logAndReject(response, method, path, requestId, "anonymous", commandWrite,
                            413, TransportErrorCode.REQUEST_TOO_LARGE.code(), "http.payload_too_large", startNanos);
                    return false;
                }
                logAndReject(response, method, path, requestId, "anonymous", commandWrite,
                        400, TransportErrorCode.INVALID_REQUEST.code(), "http.invalid_request", startNanos);
                return false;
            }
        }
        if (request.getContentLengthLong() > maxBytes) {
            logAndReject(response, method, path, requestId, "anonymous", commandWrite,
                    413, TransportErrorCode.REQUEST_TOO_LARGE.code(), "http.payload_too_large", startNanos);
            return false;
        }
        return true;
    }

    private boolean preflightAuthRateLimit(
            HttpServletRequest request,
            HttpServletResponse response,
            String method,
            String path,
            String clientIp,
            String requestId,
            boolean commandWrite,
            long startNanos) throws IOException {
        try {
            rateLimiters.acquireAuthIp(clientIp);
            RequestContext.setPreflightVerified(request, true);
            return true;
        } catch (BusinessException failure) {
            logBusinessRejection(failure, method, path, requestId, "anonymous", startNanos);
            writeRejected(response, HttpStatusMapper.httpStatus(failure), failure.code(), requestId, commandWrite);
            return false;
        } catch (RuntimeException unexpected) {
            String code = TransportErrorCode.INTERNAL_ERROR.code();
            runtime.log().error("http.internal_error",
                    requestFields(requestId, method, path, "anonymous", 500, code, startNanos), unexpected);
            writeRejected(response, 500, code, requestId, commandWrite);
            return false;
        }
    }

    private boolean preflightSupplierApiRateLimit(
            HttpServletRequest request,
            HttpServletResponse response,
            String method,
            String path,
            Map<String, String> headers,
            String clientIp,
            String requestId,
            boolean commandWrite,
            long startNanos) throws IOException {
        try {
            rateLimiters.acquireSupplierShipIngress(clientIp, headers.get("x-supplier-id"));
            RequestContext.setPreflightVerified(request, true);
            return true;
        } catch (BusinessException failure) {
            logBusinessRejection(failure, method, path, requestId, "anonymous", startNanos);
            writeRejected(response, HttpStatusMapper.httpStatus(failure), failure.code(), requestId, commandWrite);
            return false;
        } catch (RuntimeException unexpected) {
            String code = TransportErrorCode.INTERNAL_ERROR.code();
            runtime.log().error("http.internal_error",
                    requestFields(requestId, method, path, "anonymous", 500, code, startNanos), unexpected);
            writeRejected(response, 500, code, requestId, commandWrite);
            return false;
        }
    }

    private boolean preflightUpload(
            HttpServletRequest request,
            HttpServletResponse response,
            String method,
            String path,
            Map<String, String> headers,
            String clientIp,
            String requestId,
            long startNanos) throws IOException {
        String actorId = "anonymous";
        try {
            Actor actor = identity.authenticate(RequestContext.extractBearerTokenHeader(headers.get("authorization")));
            actorId = actor.userId();
            RequestContext.setActor(request, actor);
            rateLimiters.acquireUpload(actor.userId(), clientIp);
            RequestContext.setPreflightVerified(request, true);
            return true;
        } catch (BusinessException failure) {
            logBusinessRejection(failure, method, path, requestId, actorId, startNanos);
            writeRejected(response, HttpStatusMapper.httpStatus(failure), failure.code(), requestId, true);
            return false;
        } catch (RuntimeException unexpected) {
            String code = TransportErrorCode.INTERNAL_ERROR.code();
            runtime.log().error("http.internal_error",
                    requestFields(requestId, method, path, actorId, 500, code, startNanos), unexpected);
            writeRejected(response, 500, code, requestId, true);
            return false;
        }
    }

    private boolean preflightReconcile(
            HttpServletRequest request,
            HttpServletResponse response,
            String method,
            String path,
            Map<String, String> headers,
            String clientIp,
            String requestId,
            long startNanos) throws IOException {
        String actorId = "anonymous";
        try {
            Actor actor = identity.authenticate(RequestContext.extractBearerTokenHeader(headers.get("authorization")));
            actorId = actor.userId();
            RequestContext.setActor(request, actor);
            reconciliation.requireReconciliationAccess(actor);
            rateLimiters.acquireReconcile(actor.userId(), clientIp);
            RequestContext.setPreflightVerified(request, true);
            return true;
        } catch (BusinessException failure) {
            logBusinessRejection(failure, method, path, requestId, actorId, startNanos);
            writeRejected(response, HttpStatusMapper.httpStatus(failure), failure.code(), requestId, true);
            return false;
        } catch (RuntimeException unexpected) {
            String code = TransportErrorCode.INTERNAL_ERROR.code();
            runtime.log().error("http.internal_error",
                    requestFields(requestId, method, path, actorId, 500, code, startNanos), unexpected);
            writeRejected(response, 500, code, requestId, true);
            return false;
        }
    }

    private void logAndReject(
            HttpServletResponse response,
            String method,
            String path,
            String requestId,
            String actorId,
            boolean commandWrite,
            int status,
            String code,
            String logEvent,
            long startNanos) throws IOException {
        runtime.log().warn(logEvent, requestFields(requestId, method, path, actorId, status, code, startNanos));
        writeRejected(response, status, code, requestId, commandWrite);
    }

    private void logBusinessRejection(
            BusinessException failure, String method, String path, String requestId, String actorId, long startNanos) {
        int status = HttpStatusMapper.httpStatus(failure);
        var fields = requestFields(requestId, method, path, actorId, status, failure.code(), startNanos);
        var conflict = extractRetryableConflict(failure);
        if (conflict != null) {
            fields.put("dbSqlState", conflict.sqlState());
            fields.put("dbVendorCode", conflict.vendorCode());
            fields.put("dbAttempts", conflict.attempts());
            fields.put("dbCleanupFailures", conflict.cleanupFailures());
            runtime.log().warn("http.business_rejected", fields);
        } else if (status >= 500 || status == 429) {
            runtime.log().warn("http.business_rejected", fields);
        } else {
            runtime.log().info("http.request", fields);
        }
    }

    private void writeRejected(
            HttpServletResponse response, int status, String code, String requestId, boolean commandWrite)
            throws IOException {
        HttpData envelope = commandWrite
                ? ApiCommandErrorResponseDTO.of(requestId, code, preflightTxOutcome(status).name())
                : ApiErrorResponseDTO.of(requestId, code);
        byte[] encoded = StrictRecordJsonHttpMessageConverter.encodeHttpData(runtime.codec(), envelope);
        response.setStatus(status);
        response.setContentType(JSON_UTF8_CONTENT_TYPE);
        response.setHeader("X-Request-Id", requestId);
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader(HttpHeaders.CONNECTION, "close");
        response.setContentLength(encoded.length);
        response.getOutputStream().write(encoded);
    }

    private static TxOutcome preflightTxOutcome(int status) {
        return switch (status) {
            case 400, 401, 413, 415, 429 -> TxOutcome.REJECTED;
            default -> TxOutcome.UNKNOWN;
        };
    }

    static DatabaseRetryableConflict extractRetryableConflict(BusinessException failure) {
        if (failure instanceof DatabaseRetryableConflict conflict) {
            return conflict;
        }
        for (Throwable suppressed : failure.getSuppressed()) {
            if (suppressed instanceof DatabaseRetryableConflict conflict) {
                return conflict;
            }
        }
        return null;
    }

    static Map<String, Object> requestFields(
            String requestId, String method, String path, String actorId, int status, String code, long startNanos) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("requestId", requestId);
        fields.put("method", method);
        fields.put("path", path);
        fields.put("actorId", actorId == null || actorId.isBlank() ? "anonymous" : actorId);
        fields.put("status", status);
        fields.put("code", code);
        fields.put("latencyMs", HttpStatusMapper.elapsedMillis(startNanos));
        return fields;
    }
}
