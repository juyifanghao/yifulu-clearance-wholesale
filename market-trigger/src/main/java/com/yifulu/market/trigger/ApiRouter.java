package com.yifulu.market.trigger;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.CaseSupport;
import com.yifulu.market.cases.CommandExecutionOutcome;
import com.yifulu.market.cases.DefaultCommandKernel;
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

/** 无框架 HTTP 执行内核；由 Spring MVC 控制器按端点直接调用，同时保留无框架 {@link #handle(Request)} 门面供单元测试复用。 */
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

    @FunctionalInterface
    public interface RouteOperation {
        Response execute(ExecutionContext ctx);
    }

    @FunctionalInterface
    public interface AuthenticatedOperation {
        Response execute(Actor actor, ExecutionContext ctx);
    }

    public static final class ExecutionContext {
        private final Request request;
        private final String requestId;
        private final long startNanos;
        private final boolean commandWrite;
        private final boolean routePreflighted;
        private final Supplier<CommandExecutionOutcome> txOutcomeSupplier;
        private String actorId = "anonymous";
        private boolean logAccess = true;

        private ExecutionContext(
                Request request,
                String requestId,
                long startNanos,
                boolean commandWrite,
                boolean routePreflighted,
                Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
            this.request = request;
            this.requestId = requestId;
            this.startNanos = startNanos;
            this.commandWrite = commandWrite;
            this.routePreflighted = routePreflighted;
            this.txOutcomeSupplier = txOutcomeSupplier;
        }

        public Request request() {
            return request;
        }

        public String requestId() {
            return requestId;
        }

        public long startNanos() {
            return startNanos;
        }

        public boolean commandWrite() {
            return commandWrite;
        }

        public boolean routePreflighted() {
            return routePreflighted;
        }

        public Supplier<CommandExecutionOutcome> txOutcomeSupplier() {
            return txOutcomeSupplier;
        }

        public String actorId() {
            return actorId;
        }

        void actorId(String actorId) {
            this.actorId = actorId;
        }

        void skipAccessLog() {
            this.logAccess = false;
        }

        boolean shouldLogAccess() {
            return logAccess;
        }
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
                caseSupport.authorization(),
                caseSupport.runtime(),
                new PlatformMaintenanceCases(caseSupport.authorization(), caseSupport.runtime()),
                new ReconciliationCases(caseSupport.kernel(), caseSupport.authorization(), caseSupport.journal(),
                        caseSupport.runtime()),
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
        this(authorization, runtime, maintenance, reconciliation, identity, fulfillment, suppliers, evidenceCases,
                queries, jobs, catalog, new ApiRateLimiters(Objects.requireNonNull(runtime, "runtime").clock()));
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
            CommandCatalog catalog,
            ApiRateLimiters rateLimiters) {
        Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        Objects.requireNonNull(maintenance, "maintenance");
        this.reconciliation = Objects.requireNonNull(reconciliation, "reconciliation");
        this.identity = identity;
        this.fulfillment = fulfillment;
        this.rateLimiters = Objects.requireNonNull(rateLimiters, "rateLimiters");
        this.publicRoutes = new PublicRouteHandler(
                this.runtime,
                identity,
                fulfillment,
                evidenceCases,
                queries,
                this.rateLimiters);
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
                this.rateLimiters);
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

    public Response notFound(String method, String path, Map<String, String> headers, String clientIp) {
        long startNanos = System.nanoTime();
        Map<String, String> safeHeaders = headers == null ? Map.of() : headers;
        String requestId = HttpStatusMapper.resolveRequestId(safeHeaders);
        var synthetic = new Request(method, path, Map.of(), safeHeaders, "", clientIp);
        String code = CommonErrorCode.NOT_FOUND.code();
        runtime.log().info("http.request", requestFields(requestId, synthetic, "anonymous", 404, code, startNanos));
        return buildErrorResponse(HttpStatusMapper.isCommandWriteRoute(method, path), 404, code, requestId,
                TxOutcome.UNKNOWN);
    }

    public Response internalError(String method, String path, Map<String, String> headers, String clientIp,
            Throwable unexpected) {
        long startNanos = System.nanoTime();
        Map<String, String> safeHeaders = headers == null ? Map.of() : headers;
        String requestId = HttpStatusMapper.resolveRequestId(safeHeaders);
        var synthetic = new Request(method, path, Map.of(), safeHeaders, "", clientIp);
        String code = TransportErrorCode.INTERNAL_ERROR.code();
        runtime.log().error("http.internal_error",
                requestFields(requestId, synthetic, "anonymous", 500, code, startNanos), unexpected);
        return buildErrorResponse(HttpStatusMapper.isCommandWriteRoute(method, path), 500, code, requestId,
                TxOutcome.UNKNOWN);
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
        return execute(request, routePreflighted, this::dispatchLegacyPath);
    }

    public Response execute(Request request, boolean routePreflighted, RouteOperation operation) {
        String requestId = HttpStatusMapper.resolveRequestId(request);
        long startNanos = System.nanoTime();
        boolean commandWrite = HttpStatusMapper.isCommandWriteRoute(request.method(), request.path());
        try (var txScope = DefaultCommandKernel.openCommandOutcomeScope()) {
            var ctx = new ExecutionContext(request, requestId, startNanos, commandWrite, routePreflighted,
                    txScope::outcome);
            try {
                int maxBytes = maxBodyBytes(request.method(), request.path());
                if (HttpStatusMapper.exceedsUtf8Bytes(request.body(), maxBytes)) {
                    String payloadLargeCode = TransportErrorCode.REQUEST_TOO_LARGE.code();
                    runtime.log().warn("http.payload_too_large",
                            requestFields(requestId, request, ctx.actorId(), 413, payloadLargeCode, startNanos));
                    return buildErrorResponse(commandWrite, 413, payloadLargeCode, requestId, TxOutcome.UNKNOWN);
                }
                Response response = operation.execute(ctx);
                return ctx.shouldLogAccess()
                        ? completeSuccess(request, ctx.actorId(), requestId, startNanos, response)
                        : HttpStatusMapper.withRequestId(response, requestId);
            } catch (BusinessException requestFailure) {
                int statusCode = HttpStatusMapper.httpStatus(requestFailure);
                var fields = requestFields(requestId, request, ctx.actorId(), statusCode, requestFailure.code(),
                        startNanos);
                logRejection(requestFailure, statusCode, fields);
                return buildErrorResponse(commandWrite, statusCode, requestFailure.code(), requestId,
                        txScope.outcome().txOutcome());
            } catch (IllegalArgumentException invalidArg) {
                String invalidRequestCode = TransportErrorCode.INVALID_REQUEST.code();
                runtime.log().warn("http.invalid_request",
                        requestFields(requestId, request, ctx.actorId(), 400, invalidRequestCode, startNanos));
                return buildErrorResponse(commandWrite, 400, invalidRequestCode, requestId, TxOutcome.UNKNOWN);
            } catch (RuntimeException unexpected) {
                String internalCode = TransportErrorCode.INTERNAL_ERROR.code();
                var fields = requestFields(requestId, request, ctx.actorId(), 500, internalCode, startNanos);
                runtime.log().error("http.internal_error", fields, unexpected);
                return buildErrorResponse(commandWrite, 500, internalCode, requestId, TxOutcome.UNKNOWN);
            }
        }
    }

    public Response executeAuthenticated(Request request, boolean routePreflighted, AuthenticatedOperation operation) {
        return execute(request, routePreflighted, ctx -> {
            Actor actor = authenticate(ctx);
            return operation.execute(actor, ctx);
        });
    }

    private Actor authenticate(ExecutionContext ctx) {
        Actor actor = identity.authenticate(HttpStatusMapper.bearerToken(ctx.request()));
        ctx.actorId(actor.userId());
        return actor;
    }

    // ---- Typed Endpoint Operations (invoked directly by Spring MVC controllers & shared with handle()) ----

    public Response health(ExecutionContext ctx) {
        ctx.skipAccessLog();
        return publicRoutes.health(ctx.requestId(), ctx.startNanos());
    }

    public Response categories(String scene, ExecutionContext ctx) {
        return publicRoutes.categories(scene, ctx.requestId());
    }

    public Response shop(String merchantId, ExecutionContext ctx) {
        return publicRoutes.shop(merchantId, ctx.requestId());
    }

    public Response shopLogo(String merchantId) {
        return publicRoutes.shopLogo(merchantId);
    }

    public Response catalog(String scene, String category, String saleMode, String spuId, String q,
            String merchantId, String cursor, ExecutionContext ctx) {
        return publicRoutes.catalog(scene, category, saleMode, spuId, q, merchantId, cursor, ctx.requestId());
    }

    public Response catalogDetail(String listingId, ExecutionContext ctx) {
        return publicRoutes.catalogDetail(listingId, ctx.requestId());
    }

    public Response publicMedia(String listingId, String evidenceId) {
        return publicRoutes.publicMedia(listingId, evidenceId);
    }

    public Response register(ExecutionContext ctx) {
        Request req = ctx.request();
        return publicRoutes.register(req.headers(), req.body(), req.remoteAddress(), ctx.requestId());
    }

    public Response login(ExecutionContext ctx) {
        Request req = ctx.request();
        return publicRoutes.login(req.body(), req.remoteAddress(), ctx.requestId());
    }

    public Response wechatLogin(ExecutionContext ctx) {
        Request req = ctx.request();
        return publicRoutes.wechatLogin(req.body(), req.remoteAddress(), ctx.requestId());
    }

    public Response logout(ExecutionContext ctx) {
        Request req = ctx.request();
        return publicRoutes.logout(req.headers(), req.remoteAddress(), ctx.requestId());
    }

    public Response executeCommand(String commandName, Actor actor, ExecutionContext ctx) {
        return dispatchCommand(commandName, ctx.request(), actor, ctx.requestId(), ctx.routePreflighted(),
                ctx.txOutcomeSupplier());
    }

    public Response me(Actor actor, ExecutionContext ctx) {
        return specialRoutes.me(actor, ctx.requestId());
    }

    public Response dashboard(Actor actor, String scope, String merchantId, String window, ExecutionContext ctx) {
        return specialRoutes.dashboard(actor, scope, merchantId, window, ctx.requestId());
    }

    public Response cart(Actor actor, ExecutionContext ctx) {
        return specialRoutes.cart(actor, ctx.requestId());
    }

    public Response commandReceipt(Actor actor, String command, String key, String quoteId, ExecutionContext ctx) {
        return specialRoutes.commandReceipt(actor, command, key, quoteId, ctx.requestId());
    }

    public Response query(Actor actor, String scope, String view, String merchantId, String supplierId,
            String cursor, String state, String orderId, String enrich, ExecutionContext ctx) {
        return specialRoutes.query(actor, scope, view, merchantId, supplierId, cursor, state, orderId, enrich,
                ctx.requestId());
    }

    public Response supplierReconciliation(Actor actor, String merchantId, String supplierId, String from,
            String to, String format, ExecutionContext ctx) {
        return specialRoutes.supplierReconciliation(actor, merchantId, supplierId, from, to, format, ctx.requestId());
    }

    public Response resource(Actor actor, String view, String id, ExecutionContext ctx) {
        return specialRoutes.resource(actor, view, id, ctx.requestId());
    }

    public Response afterSalesPools(Actor actor, String orderId, ExecutionContext ctx) {
        return specialRoutes.afterSalesPools(actor, orderId, ctx.requestId());
    }

    public Response orderMedia(Actor actor, String orderId, String evidenceId) {
        return specialRoutes.orderMedia(actor, orderId, evidenceId);
    }

    public Response evidence(Actor actor, String id) {
        return specialRoutes.evidence(actor, id);
    }

    public Response wechatNotify(String accountKey, ExecutionContext ctx) {
        Request req = ctx.request();
        return publicRoutes.wechatNotify(accountKey, req.headers(), req.body());
    }

    public Response wechatSimulatePay(ExecutionContext ctx) {
        if (!publicRoutes.isWechatSimulatorEnabled()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        Actor actor = authenticate(ctx);
        return specialRoutes.wechatSimulatePay(actor, ctx.request().body(), ctx.requestId());
    }

    public Response wechatPrepay(Actor actor, ExecutionContext ctx) {
        return specialRoutes.wechatPrepay(actor, ctx.request().body(), ctx.requestId());
    }

    public Response wechatQuery(Actor actor, ExecutionContext ctx) {
        return specialRoutes.wechatQuery(actor, ctx.request().body(), ctx.requestId());
    }

    public Response wechatClose(Actor actor, ExecutionContext ctx) {
        return specialRoutes.wechatClose(actor, ctx.request().body(), ctx.requestId());
    }

    public Response wechatRefund(Actor actor, ExecutionContext ctx) {
        return specialRoutes.wechatRefund(actor, ctx.request().body(), ctx.requestId());
    }

    public Response wechatResolveAbnormalRefund(Actor actor, ExecutionContext ctx) {
        Request req = ctx.request();
        return specialRoutes.wechatResolveAbnormalRefund(actor, req.headers(), req.body(), ctx.requestId(),
                ctx.txOutcomeSupplier());
    }

    public Response supplierApiShipment(ExecutionContext ctx) {
        Request req = ctx.request();
        return publicRoutes.supplierApiShipment(req.headers(), req.body(), req.remoteAddress(), ctx.requestId(),
                ctx::actorId);
    }

    public Response rotateSupplierApiKey(Actor actor, String supplierId, ExecutionContext ctx) {
        return specialRoutes.rotateSupplierApiKey(actor, supplierId, ctx.requestId());
    }

    public Response lookupPickupCode(Actor actor, ExecutionContext ctx) {
        Request req = ctx.request();
        return specialRoutes.lookupPickupCode(actor, req.body(), req.remoteAddress(), ctx.requestId());
    }

    public Response pickupCode(Actor actor, String shipmentId, ExecutionContext ctx) {
        return specialRoutes.pickupCode(actor, shipmentId, ctx.requestId());
    }

    public Response shipmentTracking(Actor actor, String shipmentId, ExecutionContext ctx) {
        return specialRoutes.shipmentTracking(actor, shipmentId, ctx.requestId());
    }

    public Response issueWaybill(Actor actor, ExecutionContext ctx) {
        Request req = ctx.request();
        return specialRoutes.issueWaybill(actor, req.headers(), req.body(), ctx.requestId(), ctx.txOutcomeSupplier());
    }

    public Response adminRunJobs(Actor actor, ExecutionContext ctx) {
        return specialRoutes.adminRunJobs(actor, ctx.requestId());
    }

    public Response adminPiiEncryptionStatus(Actor actor, ExecutionContext ctx) {
        return specialRoutes.adminPiiEncryptionStatus(actor, ctx.requestId());
    }

    public Response adminReencryptPii(Actor actor, String batchLimitQuery, ExecutionContext ctx) {
        return specialRoutes.adminReencryptPii(actor, batchLimitQuery, ctx.request().body(), ctx.requestId());
    }

    private Response dispatchLegacyPath(ExecutionContext ctx) {
        Request request = ctx.request();
        var publicResult = publicRoutes.dispatch(request, ctx.requestId(), ctx.startNanos(), ctx::actorId);
        if (publicResult != null) {
            if (!publicResult.logRequest()) {
                ctx.skipAccessLog();
            }
            return publicResult.response();
        }
        Actor actor = authenticate(ctx);
        if ("POST".equals(request.method()) && request.path().startsWith("/api/commands/")) {
            return dispatchCommand(request.path().substring(14), request, actor, ctx.requestId(),
                    ctx.routePreflighted(), ctx.txOutcomeSupplier());
        }
        Response specialResponse = specialRoutes.dispatchAuthenticated(request, actor, ctx.requestId(),
                ctx.commandWrite(), ctx.txOutcomeSupplier());
        if (specialResponse != null) {
            return specialResponse;
        }
        throw new BusinessException(CommonErrorCode.NOT_FOUND);
    }

    private Response buildErrorResponse(
            boolean commandWrite, int statusCode, String code, String requestId, TxOutcome txOutcome) {
        return HttpStatusMapper.withRequestId(
                commandWrite
                        ? commandError(statusCode, code, requestId, txOutcome.name())
                        : error(statusCode, code, requestId),
                requestId);
    }

    private Response dispatchCommand(String commandName, Request request, Actor actor, String requestId,
            boolean routePreflighted, Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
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
