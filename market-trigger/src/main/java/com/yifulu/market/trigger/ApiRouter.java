package com.yifulu.market.trigger;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.CommandExecutionOutcome;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.cases.PlatformMaintenanceCases;
import com.yifulu.market.cases.QueryFacade;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.ReconciliationCases;
import com.yifulu.market.cases.ReliabilityJobs;
import com.yifulu.market.cases.SupplierCases;
import com.yifulu.market.cases.TxOutcome;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.DatabaseRetryableConflict;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** 无框架路由内核；Spring MVC 与 JDK 验收服务器使用同一鉴权、命令和查询实现。 */
public final class ApiRouter {
    public static final int DEFAULT_MAX_BODY_BYTES = HttpStatusMapper.DEFAULT_MAX_BODY_BYTES;
    public static final int RECONCILE_MAX_BODY_BYTES = HttpStatusMapper.RECONCILE_MAX_BODY_BYTES;
    public static final int UPLOAD_MAX_BODY_BYTES = HttpStatusMapper.UPLOAD_MAX_BODY_BYTES;

    public interface HealthProbe {
        boolean storageHealthy();

        boolean diskHealthy();

        boolean schedulerHealthy();

        HealthProbe ALWAYS_UP = new HealthProbe() {
            @Override
            public boolean storageHealthy() {
                return true;
            }

            @Override
            public boolean diskHealthy() {
                return true;
            }

            @Override
            public boolean schedulerHealthy() {
                return true;
            }
        };
    }

    private final ReadOnlyCaseRuntime runtime;
    private final ReconciliationCases reconciliation;
    private final IdentityCases identity;
    private final FulfillmentCases fulfillment;
    private final ApiRateLimiters rateLimiters;
    private final PublicRouteHandler publicRoutes;
    private final SpecialRouteDispatcher specialRoutes;
    private final Map<String, CommandSpec<?>> handlers = new LinkedHashMap<>();

    public ApiRouter(CaseSupport caseSupport, IdentityCases identity, FulfillmentCases fulfillment,
            EvidenceCases evidenceCases, QueryFacade queries, ReliabilityJobs jobs, CommandCatalog catalog) {
        this(caseSupport, identity, fulfillment, new SupplierCases(caseSupport), evidenceCases, queries, jobs, catalog);
    }

    public ApiRouter(CaseSupport caseSupport, IdentityCases identity, FulfillmentCases fulfillment,
            SupplierCases suppliers, EvidenceCases evidenceCases, QueryFacade queries, ReliabilityJobs jobs,
            CommandCatalog catalog) {
        this(
                caseSupport,
                caseSupport,
                new PlatformMaintenanceCases(caseSupport, caseSupport),
                new ReconciliationCases(caseSupport, caseSupport, caseSupport, caseSupport),
                identity,
                fulfillment,
                suppliers,
                evidenceCases,
                queries,
                jobs,
                catalog);
    }

    public ApiRouter(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            PlatformMaintenanceCases maintenance,
            ReconciliationCases reconciliation,
            IdentityCases identity,
            FulfillmentCases fulfillment,
            SupplierCases suppliers,
            EvidenceCases evidenceCases,
            QueryFacade queries,
            ReliabilityJobs jobs,
            CommandCatalog catalog) {
        Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        Objects.requireNonNull(maintenance, "maintenance");
        this.reconciliation = Objects.requireNonNull(reconciliation, "reconciliation");
        this.identity = identity;
        this.fulfillment = fulfillment;
        this.rateLimiters = new ApiRateLimiters(this.runtime.clock());
        this.publicRoutes = new PublicRouteHandler(
                this.runtime,
                identity,
                fulfillment,
                evidenceCases,
                queries,
                rateLimiters);
        this.specialRoutes = new SpecialRouteDispatcher(
                authorization,
                this.runtime,
                new ReadContracts(this.runtime.codec()),
                maintenance,
                fulfillment,
                suppliers,
                evidenceCases,
                queries,
                jobs,
                rateLimiters);
        for (var spec : catalog.commands()) {
            if (handlers.putIfAbsent(spec.name(), spec) != null) {
                throw new IllegalArgumentException("Duplicate command " + spec.name());
            }
        }
    }

    public void enableHealthProbe(HealthProbe probe) {
        publicRoutes.enableHealthProbe(probe);
    }

    public void enableWechat(WechatPaymentCases service) {
        publicRoutes.enableWechat(service);
        specialRoutes.enableWechat(service);
    }

    public void enableWechatShipping(WechatShippingSyncCases service) {
        publicRoutes.enableWechatShipping(service);
        specialRoutes.enableWechatShipping(service);
    }

    public void enableLogistics(LogisticsQueryCases service) {
        publicRoutes.enableLogistics(service);
        specialRoutes.enableLogistics(service);
    }

    public Map<String, Class<?>> commandTypes() {
        var types = new TreeMap<String, Class<?>>();
        handlers.forEach((name, spec) -> types.put(name, spec.type()));
        return types;
    }

    public static boolean isUploadRoute(String method, String path) {
        return HttpStatusMapper.isUploadRoute(method, path);
    }

    public static boolean isReconcileRoute(String method, String path) {
        return HttpStatusMapper.isReconcileRoute(method, path);
    }

    public static int maxBodyBytes(String method, String path) {
        return HttpStatusMapper.maxBodyBytes(method, path);
    }

    /**
     * 在宿主读取任何请求体字节之前执行声明长度检查与上传/大账单对账路由前置鉴权/限流。
     */
    public Optional<Response> preflight(String method, String path, Map<String, String> headers,
            long contentLengthHeader, String clientIp) {
        Map<String, String> requestHeaders = headers == null ? Map.of() : headers;
        int maxBytes = maxBodyBytes(method, path);
        String rawContentLength = requestHeaders.get("content-length");
        if (rawContentLength != null && !rawContentLength.isBlank()) {
            String trimmed = rawContentLength.strip();
            try {
                long parsed = Long.parseLong(trimmed);
                if (parsed < 0) {
                    return Optional.of(earlyError(method, path, requestHeaders, clientIp, "anonymous", 400,
                            "INVALID_REQUEST", "http.invalid_request"));
                }
                if (parsed > maxBytes) {
                    return Optional.of(payloadTooLarge(method, path, requestHeaders, clientIp));
                }
            } catch (NumberFormatException ex) {
                if (trimmed.matches("\\+?\\d+")) {
                    return Optional.of(payloadTooLarge(method, path, requestHeaders, clientIp));
                }
                return Optional.of(earlyError(method, path, requestHeaders, clientIp, "anonymous", 400,
                        "INVALID_REQUEST", "http.invalid_request"));
            }
        }
        if (contentLengthHeader > maxBytes) {
            return Optional.of(payloadTooLarge(method, path, requestHeaders, clientIp));
        }
        if (isUploadRoute(method, path)) {
            return preflightUpload(requestHeaders, clientIp);
        }
        if (isReconcileRoute(method, path)) {
            return preflightReconcile(requestHeaders, clientIp);
        }
        return Optional.empty();
    }

    /**
     * 针对 POST /api/commands/evidence.upload 在读取请求体流前验证会话令牌、账户启用状态与上传限流。
     */
    public Optional<Response> preflightUpload(Map<String, String> headers, String clientIp) {
        return guardedPreflight("POST", "/api/commands/evidence.upload", headers, clientIp,
                authenticated -> authenticated.accept(preAuthorizeUpload(headers, clientIp).userId()));
    }

    public Actor preAuthorizeUpload(Map<String, String> headers, String clientIp) {
        Actor actor = identity.authenticate(HttpStatusMapper.bearerToken(headers));
        rateLimiters.acquireUpload(actor.userId(), clientIp);
        return actor;
    }

    /**
     * 针对 POST /api/commands/finance.reconcile 在读取大账单请求体前验证会话、platform.reconciliation.read 权限与专属限流。
     */
    public Optional<Response> preflightReconcile(Map<String, String> headers, String clientIp) {
        return guardedPreflight("POST", "/api/commands/finance.reconcile", headers, clientIp, authenticated -> {
            Actor actor = identity.authenticate(HttpStatusMapper.bearerToken(headers));
            authenticated.accept(actor.userId());
            reconciliation.requireReconciliationAccess(actor);
            rateLimiters.acquireReconcile(actor.userId(), clientIp);
        });
    }

    /** 认证成功后才把 actor 曝光给日志；认证/权限/限流失败统一走同一错误与日志路径。 */
    private Optional<Response> guardedPreflight(String method, String path, Map<String, String> headers,
            String clientIp, PreflightAction action) {
        long startNanos = System.nanoTime();
        Map<String, String> safeHeaders = headers == null ? Map.of() : headers;
        String requestId = HttpStatusMapper.resolveRequestId(safeHeaders);
        String[] actorRef = {"anonymous"};
        var synthetic = new Request(method, path, Map.of(), safeHeaders, "", clientIp);
        try {
            action.run(id -> actorRef[0] = id);
            return Optional.empty();
        } catch (BusinessException preflightFailure) {
            int statusCode = HttpStatusMapper.httpStatus(preflightFailure);
            var fields = requestFields(requestId, synthetic, actorRef[0], statusCode, preflightFailure.code(),
                    startNanos);
            logRejection(preflightFailure, statusCode, fields);
            return Optional.of(HttpStatusMapper.withRequestId(
                    error(statusCode, preflightFailure.code(), requestId), requestId));
        } catch (RuntimeException unexpected) {
            String internalCode = TransportErrorCode.INTERNAL_ERROR.code();
            var fields = requestFields(requestId, synthetic, actorRef[0], 500, internalCode, startNanos);
            runtime.log().error("http.internal_error", fields, unexpected);
            return Optional.of(HttpStatusMapper.withRequestId(error(500, internalCode, requestId), requestId));
        }
    }

    @FunctionalInterface
    private interface PreflightAction {
        void run(Consumer<String> authenticatedActor);
    }

    public Response payloadTooLarge(String method, String path, Map<String, String> headers, String clientIp) {
        return earlyError(method, path, headers, clientIp, "anonymous", 413,
                TransportErrorCode.REQUEST_TOO_LARGE.code(), "http.payload_too_large");
    }

    public Response invalidRequest(String method, String path, Map<String, String> headers, String clientIp) {
        return earlyError(method, path, headers, clientIp, "anonymous", 400,
                TransportErrorCode.INVALID_REQUEST.code(), "http.invalid_request");
    }

    private Response earlyError(String method, String path, Map<String, String> headers, String clientIp,
            String actorId, int httpStatus, String code, String logEvent) {
        long startNanos = System.nanoTime();
        Map<String, String> safeHeaders = headers == null ? Map.of() : headers;
        String requestId = HttpStatusMapper.resolveRequestId(safeHeaders);
        var synthetic = new Request(method, path, Map.of(), safeHeaders, "", clientIp);
        runtime.log().warn(logEvent, requestFields(requestId, synthetic, actorId, httpStatus, code, startNanos));
        return HttpStatusMapper.withRequestId(
                HttpStatusMapper.isCommandWriteRoute(method, path)
                        ? commandError(httpStatus, code, requestId, TxOutcome.UNKNOWN.name())
                        : error(httpStatus, code, requestId),
                requestId);
    }

    public Response handle(Request request) {
        return handle(request, false);
    }

    public Response handle(Request request, boolean routePreflighted) {
        String requestId = HttpStatusMapper.resolveRequestId(request);
        long startNanos = System.nanoTime();
        String[] actorRef = {"anonymous"};
        boolean commandWrite = HttpStatusMapper.isCommandWriteRoute(request.method(), request.path());
        try (var txScope = CaseSupport.openCommandOutcomeScope()) {
            try {
                int maxBytes = maxBodyBytes(request.method(), request.path());
                if (HttpStatusMapper.exceedsUtf8Bytes(request.body(), maxBytes)) {
                    String payloadLargeCode = TransportErrorCode.REQUEST_TOO_LARGE.code();
                    runtime.log().warn("http.payload_too_large",
                            requestFields(requestId, request, actorRef[0], 413, payloadLargeCode, startNanos));
                    return HttpStatusMapper.withRequestId(
                            commandWrite
                                    ? commandError(413, payloadLargeCode, requestId,
                                            TxOutcome.UNKNOWN.name())
                                    : error(413, payloadLargeCode, requestId),
                            requestId);
                }
                var publicResult = publicRoutes.dispatch(request, requestId, startNanos,
                        resolvedActor -> actorRef[0] = resolvedActor);
                if (publicResult != null) {
                    return publicResult.logRequest()
                            ? completeSuccess(request, actorRef[0], requestId, startNanos, publicResult.response())
                            : HttpStatusMapper.withRequestId(publicResult.response(), requestId);
                }
                Actor actor = identity.authenticate(HttpStatusMapper.bearerToken(request));
                actorRef[0] = actor.userId();
                if ("POST".equals(request.method()) && request.path().startsWith("/api/commands/")) {
                    Response commandResponse = dispatchCommand(request, actor, requestId, routePreflighted,
                            txScope::outcome);
                    return completeSuccess(request, actorRef[0], requestId, startNanos, commandResponse);
                }
                Response specialResponse = specialRoutes.dispatchAuthenticated(request, actor, requestId, commandWrite,
                        txScope::outcome);
                if (specialResponse != null) {
                    return completeSuccess(request, actorRef[0], requestId, startNanos, specialResponse);
                }
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            } catch (BusinessException requestFailure) {
                int statusCode = HttpStatusMapper.httpStatus(requestFailure);
                var fields = requestFields(requestId, request, actorRef[0], statusCode, requestFailure.code(),
                        startNanos);
                logRejection(requestFailure, statusCode, fields);
                return HttpStatusMapper.withRequestId(
                        commandWrite
                                ? commandError(statusCode, requestFailure.code(), requestId,
                                        txScope.outcome().txOutcome().name())
                                : error(statusCode, requestFailure.code(), requestId),
                        requestId);
            } catch (IllegalArgumentException invalidArg) {
                String invalidRequestCode = TransportErrorCode.INVALID_REQUEST.code();
                runtime.log().warn("http.invalid_request",
                        requestFields(requestId, request, actorRef[0], 400, invalidRequestCode, startNanos));
                return HttpStatusMapper.withRequestId(
                        commandWrite
                                ? commandError(400, invalidRequestCode, requestId, TxOutcome.UNKNOWN.name())
                                : error(400, invalidRequestCode, requestId),
                        requestId);
            } catch (RuntimeException unexpected) {
                String internalCode = TransportErrorCode.INTERNAL_ERROR.code();
                var fields = requestFields(requestId, request, actorRef[0], 500, internalCode, startNanos);
                runtime.log().error("http.internal_error", fields, unexpected);
                return HttpStatusMapper.withRequestId(
                        commandWrite
                                ? commandError(500, internalCode, requestId, TxOutcome.UNKNOWN.name())
                                : error(500, internalCode, requestId),
                        requestId);
            }
        }
    }

    private Response dispatchCommand(Request request, Actor actor, String requestId, boolean routePreflighted,
            Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
        String commandName = request.path().substring(14);
        var handler = handlers.get(commandName);
        if (handler == null) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        if ("evidence.upload".equals(commandName) && !routePreflighted) {
            rateLimiters.acquireUpload(actor.userId(), request.remoteAddress());
        }
        if ("finance.reconcile".equals(commandName) && !routePreflighted) {
            rateLimiters.acquireReconcile(actor.userId(), request.remoteAddress());
        }
        Object payload = handler.decodeRequest(runtime.codec(), request.body());
        if ("shipment.pickup".equals(commandName)) {
            if (!(payload instanceof ScalarRequests.Pickup pickupCmd)) {
                throw new IllegalArgumentException("Missing pickup payload");
            }
            String merchantId = fulfillment.verifyPickupAccessForShipment(actor, pickupCmd.shipmentId());
            HttpData out = rateLimiters.executePickupProtected(actor.userId(), request.remoteAddress(), merchantId,
                    () -> handler.invoke(actor, request.headers().get("idempotency-key"), pickupCmd));
            return HttpStatusMapper.okCommand(runtime.codec(), out, requestId, txOutcomeSupplier.get());
        }
        HttpData out = handler.invoke(actor, request.headers().get("idempotency-key"), payload);
        return HttpStatusMapper.okCommand(runtime.codec(), out, requestId, txOutcomeSupplier.get());
    }

    private Response completeSuccess(Request request, String actorId, String requestId, long startNanos,
            Response response) {
        runtime.log().info("http.request",
                requestFields(requestId, request, actorId, response.status(), "OK", startNanos));
        return HttpStatusMapper.withRequestId(response, requestId);
    }

    private void logRejection(BusinessException failure, int status, Map<String, Object> fields) {
        var conflict = retryableConflict(failure);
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

    private static DatabaseRetryableConflict retryableConflict(BusinessException failure) {
        if (failure instanceof DatabaseRetryableConflict conflict) {
            return conflict;
        }
        // Receipt authorization or fingerprint rejection retains the original write conflict here.
        for (var suppressed : failure.getSuppressed()) {
            if (suppressed instanceof DatabaseRetryableConflict conflict) {
                return conflict;
            }
        }
        return null;
    }

    private static Map<String, Object> requestFields(String requestId, Request request, String actorId, int status,
            String code, long startNanos) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("requestId", requestId);
        fields.put("method", request.method());
        fields.put("path", request.path());
        fields.put("actorId", actorId == null ? "anonymous" : actorId);
        fields.put("status", status);
        fields.put("code", code);
        fields.put("latencyMs", HttpStatusMapper.elapsedMillis(startNanos));
        return fields;
    }

    private Response error(int status, String code, String requestId) {
        return HttpStatusMapper.error(runtime.codec(), status, code, requestId);
    }

    private Response commandError(int status, String code, String requestId, String txOutcome) {
        return HttpStatusMapper.commandError(runtime.codec(), status, code, requestId, txOutcome);
    }

    public static int httpStatus(String errorCode) {
        return HttpStatusMapper.httpStatus(errorCode);
    }

    static int businessStatus(String code) {
        return HttpStatusMapper.businessStatus(code);
    }
}
