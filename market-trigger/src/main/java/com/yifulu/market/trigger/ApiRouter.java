package com.yifulu.market.trigger;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.api.Transport.*;
import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.*;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.function.Supplier;

/** 无框架路由内核；Spring MVC 与 JDK 验收服务器使用同一鉴权、命令和查询实现。 */
public final class ApiRouter {
    public static final int DEFAULT_MAX_BODY_BYTES = 262_144;
    public static final int RECONCILE_MAX_BODY_BYTES = 2 * 1024 * 1024;
    public static final int UPLOAD_MAX_BODY_BYTES = 4_000_000;

    private static final int AUTH_IP_LIMIT_PER_MIN = 60;
    private static final int AUTH_ACCOUNT_LIMIT_PER_MIN = 15;
    private static final int MAX_AUTH_ACCOUNT_FAILURES = 20;
    private static final int SUPPLIER_ID_LIMIT_PER_MIN = 120;
    private static final int SUPPLIER_IP_CEILING_PER_MIN = 180;
    private static final int SUPPLIER_BLANK_IP_LIMIT_PER_MIN = 30;
    private static final int MAX_SUPPLIER_AUTH_PAIR_FAILURES = 15;
    private static final int MAX_SUPPLIER_AUTH_IP_FAILURES = 30;
    private static final int UPLOAD_LIMIT_PER_MIN = 60;
    private static final int UPLOAD_IP_LIMIT_PER_MIN = 180;
    private static final int RECONCILE_LIMIT_PER_MIN = 30;
    private static final int RECONCILE_IP_LIMIT_PER_MIN = 60;
    private static final long FAILURE_WINDOW_MS = 5 * 60 * 1000L;
    private static final int MAX_PICKUP_ACTOR_FAILURES = 8;
    private static final int MAX_PICKUP_IP_FAILURES = 20;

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

    private final CaseSupport caseSupport;
    private final ReadContracts reads;
    private final PlatformMaintenanceCases maintenance;
    private final ReconciliationCases reconciliation;
    private final IdentityCases identity;
    private final FulfillmentCases fulfillment;
    private final SupplierCases suppliers;
    private final EvidenceCases evidenceCases;
    private final QueryFacade queries;
    private final ReliabilityJobs jobs;
    private HealthProbe healthProbe = HealthProbe.ALWAYS_UP;

    public void enableHealthProbe(HealthProbe probe) {
        this.healthProbe = probe == null ? HealthProbe.ALWAYS_UP : probe;
    }

    private WechatPaymentCases wechat;

    public void enableWechat(WechatPaymentCases service) {
        this.wechat = service;
    }

    private WechatShippingSyncCases wechatShipping;

    public void enableWechatShipping(WechatShippingSyncCases service) {
        this.wechatShipping = service;
    }

    private LogisticsQueryCases logistics;

    public void enableLogistics(LogisticsQueryCases service) {
        this.logistics = service;
    }

    private final Map<String, CommandSpec<?>> handlers = new LinkedHashMap<>();
    private final LruRateLimiter authIpLimits;
    private final LruRateLimiter authAccountLimits;
    private final LruRateLimiter.SlidingFailureBucket authAccountFailureLimiter;
    private final LruRateLimiter supplierShipLimits;
    private final LruRateLimiter supplierShipIpLimits;
    private final LruRateLimiter supplierShipBlankIpLimits;
    private final LruRateLimiter.SlidingFailureBucket supplierAuthPairFailures;
    private final LruRateLimiter.SlidingFailureBucket supplierAuthIpFailures;
    private final LruRateLimiter uploadLimits;
    private final LruRateLimiter uploadIpLimits;
    private final LruRateLimiter reconcileLimits;
    private final LruRateLimiter reconcileIpLimits;
    private final LruRateLimiter.SlidingFailureBucket pickupActorFailures;
    private final LruRateLimiter.SlidingFailureBucket pickupIpFailures;

    public ApiRouter(CaseSupport s, IdentityCases identity, FulfillmentCases fulfillment, EvidenceCases evidenceCases,
            QueryFacade queries, ReliabilityJobs jobs, CommandCatalog catalog) {
        this(s, identity, fulfillment, new SupplierCases(s), evidenceCases, queries, jobs, catalog);
    }

    public ApiRouter(CaseSupport caseSupport, IdentityCases identity, FulfillmentCases fulfillment,
            SupplierCases suppliers,
            EvidenceCases evidenceCases, QueryFacade queries, ReliabilityJobs jobs, CommandCatalog catalog) {
        this.caseSupport = caseSupport;
        reads = new ReadContracts(caseSupport.codec);
        this.maintenance = new PlatformMaintenanceCases(caseSupport);
        this.reconciliation = new ReconciliationCases(caseSupport);
        this.identity = identity;
        this.fulfillment = fulfillment;
        this.suppliers = suppliers;
        this.evidenceCases = evidenceCases;
        this.queries = queries;
        this.jobs = jobs;
        this.authIpLimits = new LruRateLimiter(caseSupport.clock);
        this.authAccountLimits = new LruRateLimiter(caseSupport.clock);
        this.authAccountFailureLimiter = new LruRateLimiter.SlidingFailureBucket(caseSupport.clock, FAILURE_WINDOW_MS);
        this.supplierShipLimits = new LruRateLimiter(caseSupport.clock);
        this.supplierShipIpLimits = new LruRateLimiter(caseSupport.clock);
        this.supplierShipBlankIpLimits = new LruRateLimiter(caseSupport.clock);
        this.supplierAuthPairFailures = new LruRateLimiter.SlidingFailureBucket(caseSupport.clock, FAILURE_WINDOW_MS);
        this.supplierAuthIpFailures = new LruRateLimiter.SlidingFailureBucket(caseSupport.clock, FAILURE_WINDOW_MS);
        this.uploadLimits = new LruRateLimiter(caseSupport.clock);
        this.uploadIpLimits = new LruRateLimiter(caseSupport.clock);
        this.reconcileLimits = new LruRateLimiter(caseSupport.clock);
        this.reconcileIpLimits = new LruRateLimiter(caseSupport.clock);
        this.pickupActorFailures = new LruRateLimiter.SlidingFailureBucket(caseSupport.clock, FAILURE_WINDOW_MS);
        this.pickupIpFailures = new LruRateLimiter.SlidingFailureBucket(caseSupport.clock, FAILURE_WINDOW_MS);
        for (var spec : catalog.commands())
            if (handlers.putIfAbsent(spec.name(), spec) != null)
                throw new IllegalArgumentException("Duplicate command " + spec.name());
    }

    public Map<String, Class<?>> commandTypes() {
        var types = new TreeMap<String, Class<?>>();
        handlers.forEach((k, v) -> types.put(k, v.type()));
        return types;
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

    /**
     * 在宿主读取任何请求体字节之前执行声明长度检查与上传/大账单对账路由前置鉴权/限流。
     */
    public Optional<Response> preflight(String method, String path, Map<String, String> headers,
            long contentLengthHeader, String clientIp) {
        Map<String, String> requestHeaders = headers == null ? Map.of() : headers;
        int maxBytes = maxBodyBytes(method, path);
        String rawCl = requestHeaders.get("content-length");
        if (rawCl != null && !rawCl.isBlank()) {
            String trimmed = rawCl.strip();
            try {
                long parsed = Long.parseLong(trimmed);
                if (parsed < 0) {
                    return Optional
                            .of(earlyError(method, path, requestHeaders, clientIp, "anonymous", 400, "INVALID_REQUEST",
                                    "http.invalid_request"));
                }
                if (parsed > maxBytes) {
                    return Optional.of(payloadTooLarge(method, path, requestHeaders, clientIp));
                }
            } catch (NumberFormatException ex) {
                if (trimmed.matches("\\+?\\d+")) {
                    return Optional.of(payloadTooLarge(method, path, requestHeaders, clientIp));
                }
                return Optional
                        .of(earlyError(method, path, requestHeaders, clientIp, "anonymous", 400, "INVALID_REQUEST",
                                "http.invalid_request"));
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
        Map<String, String> h = headers == null ? Map.of() : headers;
        String auth = h.getOrDefault("authorization", "");
        if (!auth.startsWith("Bearer ")) {
            throw new BusinessException("UNAUTHORIZED");
        }
        Actor actor = identity.authenticate(auth.substring(7));
        uploadLimits.acquire(actor.userId(), UPLOAD_LIMIT_PER_MIN);
        uploadIpLimits.acquire(normalizeIpKey(clientIp), UPLOAD_IP_LIMIT_PER_MIN);
        return actor;
    }

    /**
     * 针对 POST /api/commands/finance.reconcile 在读取大账单请求体前验证会话、platform.reconciliation.read 权限与专属限流。
     */
    public Optional<Response> preflightReconcile(Map<String, String> headers, String clientIp) {
        return guardedPreflight("POST", "/api/commands/finance.reconcile", headers, clientIp, authenticated -> {
            Map<String, String> h = headers == null ? Map.of() : headers;
            String auth = h.getOrDefault("authorization", "");
            if (!auth.startsWith("Bearer ")) {
                throw new BusinessException("UNAUTHORIZED");
            }
            Actor actor = identity.authenticate(auth.substring(7));
            authenticated.accept(actor.userId());
            reconciliation.requireReconciliationAccess(actor);
            reconcileLimits.acquire(actor.userId(), RECONCILE_LIMIT_PER_MIN);
            reconcileIpLimits.acquire(normalizeIpKey(clientIp), RECONCILE_IP_LIMIT_PER_MIN);
        });
    }

    /** 认证成功后才把 actor 曝光给日志；认证/权限/限流失败统一走同一错误与日志路径。 */
    private Optional<Response> guardedPreflight(String method, String path, Map<String, String> headers,
            String clientIp, PreflightAction action) {
        long startNanos = System.nanoTime();
        Map<String, String> h = headers == null ? Map.of() : headers;
        String requestId = resolveRequestId(h);
        String[] actorRef = {"anonymous"};
        var synthetic = new Request(method, path, Map.of(), h, "", clientIp);
        try {
            action.run(id -> actorRef[0] = id);
            return Optional.empty();
        } catch (BusinessException preflightFailure) {
            int st = status(preflightFailure.code());
            var fields = requestFields(requestId, synthetic, actorRef[0], st, preflightFailure.code(), startNanos);
            logRejection(preflightFailure, st, fields);
            return Optional.of(withRequestId(error(st, preflightFailure.code(), requestId), requestId));
        } catch (RuntimeException e) {
            var fields = requestFields(requestId, synthetic, actorRef[0], 500, "INTERNAL_ERROR", startNanos);
            caseSupport.log.error("http.internal_error", fields, e);
            return Optional.of(withRequestId(error(500, "INTERNAL_ERROR", requestId), requestId));
        }
    }

    @FunctionalInterface
    private interface PreflightAction {
        void run(java.util.function.Consumer<String> authenticatedActor);
    }

    public Response payloadTooLarge(String method, String path, Map<String, String> headers, String clientIp) {
        return earlyError(method, path, headers, clientIp, "anonymous", 413, "REQUEST_TOO_LARGE",
                "http.payload_too_large");
    }

    public Response invalidRequest(String method, String path, Map<String, String> headers, String clientIp) {
        return earlyError(method, path, headers, clientIp, "anonymous", 400, "INVALID_REQUEST", "http.invalid_request");
    }

    private static boolean isCommandWriteRoute(String method, String path) {
        return "POST".equals(method) && path != null && (path.startsWith("/api/commands/")
                || "/api/wechat/refund-abnormal-resolve".equals(path)
                || "/api/waybills/issue".equals(path));
    }

    private Response earlyError(String method, String path, Map<String, String> headers, String clientIp,
            String actorId, int httpStatus, String code, String logEvent) {
        long startNanos = System.nanoTime();
        Map<String, String> h = headers == null ? Map.of() : headers;
        String requestId = resolveRequestId(h);
        var synthetic = new Request(method, path, Map.of(), h, "", clientIp);
        caseSupport.log.warn(logEvent, requestFields(requestId, synthetic, actorId, httpStatus, code, startNanos));
        return withRequestId(
                isCommandWriteRoute(method, path)
                        ? commandError(httpStatus, code, requestId, CaseSupport.TxOutcome.UNKNOWN.name())
                        : error(httpStatus, code, requestId),
                requestId);
    }

    public Response handle(Request r) {
        return handle(r, false);
    }

    public Response handle(Request request, boolean routePreflighted) {
        String requestId = resolveRequestId(request);
        long startNanos = System.nanoTime();
        String actorId = "anonymous";
        boolean commandWrite = isCommandWriteRoute(request.method(), request.path());
        try (var txScope = CaseSupport.openCommandOutcomeScope()) {
            try {
                int maxBytes = maxBodyBytes(request.method(), request.path());
                if (exceedsUtf8Bytes(request.body(), maxBytes)) {
                    caseSupport.log.warn("http.payload_too_large",
                            requestFields(requestId, request, actorId, 413, "REQUEST_TOO_LARGE", startNanos));
                    return withRequestId(
                            commandWrite
                                    ? commandError(413, "REQUEST_TOO_LARGE", requestId,
                                            CaseSupport.TxOutcome.UNKNOWN.name())
                                    : error(413, "REQUEST_TOO_LARGE", requestId),
                            requestId);
                }
                if (request.method().equals("POST") && request.path().startsWith("/api/wechat/notify/")) {
                    if (wechat == null)
                        throw new BusinessException("WECHAT_PAY_NOT_CONFIGURED");
                    wechat.notification(request.path().substring(19), request.headers(), request.body());
                    return completeSuccess(request, actorId, requestId, startNanos,
                            new Response(204, "application/json", new byte[0], Map.of()));
                }
                if (request.method().equals("POST") && request.path().equals("/api/supplier-api/shipments")) {
                    String ipKey = normalizeIpKey(request.remoteAddress());
                    supplierShipIpLimits.acquire(ipKey, SUPPLIER_IP_CEILING_PER_MIN);
                    String supplierId = request.headers() == null ? null : request.headers().get("x-supplier-id");
                    String supplierKey = request.headers() == null ? null : request.headers().get("x-supplier-key");
                    if (supplierId == null || supplierId.isBlank()) {
                        supplierShipBlankIpLimits.acquire(ipKey, SUPPLIER_BLANK_IP_LIMIT_PER_MIN);
                    }
                    String verifiedSupplierId = authenticateSupplierWithProtection(ipKey, supplierId, supplierKey);
                    actorId = "supplier:" + verifiedSupplierId;
                    supplierShipLimits.acquire("sup:" + verifiedSupplierId, SUPPLIER_ID_LIMIT_PER_MIN);
                    var payload = caseSupport.codec.decode(request.body(), ScalarRequests.SupplierApiShip.class);
                    var shipment = fulfillment.supplierApiShip(verifiedSupplierId, supplierKey, payload);
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.SHIP, shipment, requestId));
                }
                if (request.path().startsWith("/api/auth/")) {
                    String ipKey = normalizeIpKey(request.remoteAddress());
                    authIpLimits.acquire(ipKey, AUTH_IP_LIMIT_PER_MIN);
                    Object result;
                    if (request.method().equals("POST") && request.path().equals("/api/auth/register")) {
                        if (!caseSupport.settings.pcStorefrontEnabled()) {
                            String authHeader = request.headers().get("authorization");
                            String bearer = authHeader != null && authHeader.startsWith("Bearer ")
                                    ? authHeader.substring(7).strip()
                                    : "";
                            identity.authorizeRegistration(bearer);
                        }
                        var c = caseSupport.codec.decode(request.body(), DedicatedRequests.Credentials.class);
                        if (c == null)
                            throw new IllegalArgumentException("Invalid credentials payload");
                        String loginKey = ipKey + "|" + normalizeLoginKey(c.login());
                        authAccountLimits.acquire(loginKey, AUTH_ACCOUNT_LIMIT_PER_MIN);
                        result = identity.register(c.login(), c.password());
                    } else if (request.method().equals("POST") && request.path().equals("/api/auth/login")) {
                        var c = caseSupport.codec.decode(request.body(), DedicatedRequests.Credentials.class);
                        if (c == null)
                            throw new IllegalArgumentException("Invalid credentials payload");
                        String normLogin = normalizeLoginKey(c.login());
                        String loginKey = ipKey + "|" + normLogin;
                        authAccountLimits.acquire(loginKey, AUTH_ACCOUNT_LIMIT_PER_MIN);
                        result = authenticateUserWithProtection(normLogin, c.login(), c.password());
                    } else if (request.method().equals("POST") && request.path().equals("/api/auth/wechat")) {
                        result = identity.wechat(
                                caseSupport.codec.decode(request.body(), DedicatedRequests.WechatCode.class).code());
                    } else if (request.method().equals("POST") && request.path().equals("/api/auth/logout")) {
                        identity.logout(token(request));
                        result = Map.of("loggedOut", true);
                    } else
                        throw new BusinessException("NOT_FOUND");
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.exact(request.method(), request.path()), result, requestId));
                }
                if (request.method().equals("GET") && request.path().equals("/api/health")) {
                    boolean storageUp = safeCheck(healthProbe::storageHealthy);
                    boolean diskUp = safeCheck(healthProbe::diskHealthy);
                    boolean schedulerUp = safeCheck(healthProbe::schedulerHealthy);
                    boolean allUp = storageUp && diskUp && schedulerUp;
                    boolean sim = wechat != null && wechat.simulator();
                    var health = new LinkedHashMap<String, Object>();
                    health.put("status", allUp ? "UP" : "DOWN");
                    health.put("storageStatus", storageUp ? "UP" : "DOWN");
                    health.put("diskStatus", diskUp ? "UP" : "DOWN");
                    health.put("schedulerStatus", schedulerUp ? "UP" : "DOWN");
                    health.put("liveMode", caseSupport.settings.liveMode());
                    health.put("testPayments", caseSupport.settings.testPaymentEnabled());
                    health.put("bankTransfer", caseSupport.settings.bankTransferEnabled());
                    if (caseSupport.settings.bankTransferEnabled()) {
                        health.put("bankPayee", caseSupport.settings.bankPayeeDisclosure());
                    }
                    health.put("wechatLogin", identity.wechatLoginConfigured());
                    health.put("wechatPayments", wechat != null && !sim);
                    health.put("wechatPaySimulator", sim);
                    health.put("wechatPayMode", wechat == null ? "DISABLED" : sim ? "SIMULATOR" : "WECHAT_V3");
                    boolean wxShipSim = wechatShipping != null && wechatShipping.simulator();
                    boolean wxShipUp = wechatShipping != null && wechatShipping.configured();
                    health.put("wechatShippingUpload", wxShipUp);
                    health.put("wechatShippingSimulator", wxShipSim);
                    health.put("wechatShippingMode",
                            !wxShipUp ? "DISABLED" : wxShipSim ? "SIMULATOR" : "WECHAT_API");
                    health.put("logisticsTrackingProvider", logistics == null ? "NONE" : logistics.trackingProvider());
                    health.put("logisticsTrackingConfigured", logistics != null && logistics.trackingConfigured());
                    health.put("waybillProvider", logistics == null ? "NONE" : logistics.waybillProvider());
                    health.put("waybillConfigured", logistics != null && logistics.waybillConfigured());
                    health.put("enabledScenes", caseSupport.settings.enabledSceneNames());
                    health.put("allowedSellerTypes", caseSupport.settings.allowedSellerTypeNames());
                    health.put("pcStorefrontEnabled", caseSupport.settings.pcStorefrontEnabled());
                    int httpStatus = allUp ? 200 : 503;
                    if (!allUp) {
                        caseSupport.log.warn("http.health_degraded", Map.of(
                                "requestId", requestId,
                                "storageStatus", storageUp ? "UP" : "DOWN",
                                "diskStatus", diskUp ? "UP" : "DOWN",
                                "schedulerStatus", schedulerUp ? "UP" : "DOWN",
                                "latencyMs", elapsedMillis(startNanos)));
                    }
                    return withRequestId(
                            json(httpStatus,
                                    HttpEnvelope.project(requestId, SpecialContract.HEALTH.response, health)),
                            requestId);
                }
                if (request.method().equals("GET") && request.path().equals("/api/categories"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.CATEGORIES, queries.categories(request.query().get("scene")),
                                    requestId));
                if (request.method().equals("GET") && request.path().startsWith("/api/shops/"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.SHOP, queries.shop(request.path().substring("/api/shops/".length())),
                                    requestId));
                if (request.method().equals("GET") && request.path().equals("/api/catalog"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.CATALOG,
                                    ReadContracts.page(
                                            queries.catalog(request.query().get("scene"),
                                                    request.query().get("category"),
                                                    request.query().get("saleMode"),
                                                    request.query().get("spuId"), request.query().get("q"),
                                                    request.query().get("merchantId"),
                                                    request.query().get("cursor"))),
                                    requestId));
                if (request.method().equals("GET") && request.path().startsWith("/api/catalog/"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.DETAIL,
                                    queries.detail(request.path().substring("/api/catalog/".length())),
                                    requestId));
                if (request.method().equals("GET") && request.path().startsWith("/api/media/")) {
                    String[] parts = request.path().substring(11).split("/");
                    if (parts.length != 2)
                        throw new BusinessException("NOT_FOUND");
                    var e = evidenceCases.publicProductEvidence(parts[0], parts[1]);
                    return completeSuccess(request, actorId, requestId, startNanos,
                            new Response(200, e.mediaType(), evidenceCases.readBlob(e),
                                    Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff")));
                }
                // 演示模拟支付入口：仅模拟器装配时开放，未启用时一律 404。
                if (request.path().startsWith("/api/wechat/simulator/") && (wechat == null || !wechat.simulator()))
                    throw new BusinessException("NOT_FOUND");
                Actor actor = identity.authenticate(token(request));
                actorId = actor.userId();
                if (request.method().equals("POST") && request.path().startsWith("/api/wechat/")) {
                    if (wechat == null)
                        throw new BusinessException("WECHAT_PAY_NOT_CONFIGURED");
                    Object result;
                    switch (request.path()) {
                        case "/api/wechat/simulator/pay" -> {
                            var c = caseSupport.codec.decode(request.body(), DedicatedRequests.SimulatedPayment.class);
                            result = wechat.simulate(actor, c.paymentId(), c.outcome());
                        }
                        case "/api/wechat/prepay" ->
                            result = wechat.prepare(actor,
                                    caseSupport.codec.decode(request.body(), DedicatedRequests.PaymentReference.class)
                                            .paymentId());
                        case "/api/wechat/query" ->
                            result = wechat.query(actor,
                                    caseSupport.codec.decode(request.body(), DedicatedRequests.PaymentReference.class)
                                            .paymentId());
                        case "/api/wechat/close" -> {
                            var closed = wechat.close(actor,
                                    caseSupport.codec.decode(request.body(), DedicatedRequests.PaymentReference.class)
                                            .paymentId());
                            result = reads.trade.closedOrder(caseSupport, actor, closed);
                        }
                        case "/api/wechat/refund" -> result = wechat.executeRefund(actor,
                                caseSupport.codec.decode(request.body(), DedicatedRequests.RefundReference.class)
                                        .refundId());
                        case "/api/wechat/refund-abnormal-resolve" -> {
                            var c = caseSupport.codec.decode(request.body(),
                                    DedicatedRequests.AbnormalRefundResolution.class);
                            if (c == null)
                                throw new IllegalArgumentException("Missing abnormal refund resolution payload");
                            result = wechat.resolveAbnormalRefund(actor, request.headers().get("idempotency-key"),
                                    c.refundId(), c.offlineReference(), c.amountCents(), c.refundedAt());
                        }
                        default -> throw new BusinessException("NOT_FOUND");
                    }
                    var contract = SpecialContract.exact(request.method(), request.path());
                    return completeSuccess(request, actorId, requestId, startNanos,
                            commandWrite
                                    ? okCommand(contract, result, requestId, txScope.outcome())
                                    : ok(contract, result, requestId));
                }
                if (request.method().equals("GET") && request.path().equals("/api/me"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.ME, queries.me(actor), requestId));
                if (request.method().equals("GET") && request.path().equals("/api/dashboard"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.DASHBOARD,
                                    queries.dashboard(actor, request.query().get("scope"),
                                            request.query().get("merchantId"),
                                            request.query().get("window")),
                                    requestId));
                if (request.method().equals("GET") && request.path().equals("/api/cart"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.CART, queries.cartView(actor), requestId));
                if (request.method().equals("GET") && request.path().equals("/api/command-receipts"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.COMMAND_RECEIPT,
                                    queries.commandReceipt(actor, request.query().get("command"),
                                            request.query().get("key"), request.query().get("quoteId")),
                                    requestId));
                if (request.method().equals("GET") && request.path().equals("/api/query")) {
                    String scope = request.query().getOrDefault("scope", "buyer");
                    var view = ReadView.of(request.query().getOrDefault("view", "orders"));
                    boolean enrich = "true".equalsIgnoreCase(request.query().get("enrich"));
                    var page = queries.listForResponse(actor, view.view(), scope,
                            request.query().get("merchantId"), request.query().get("supplierId"),
                            request.query().get("cursor"),
                            request.query().get("state"), request.query().get("orderId"),
                            enrich);
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(ReadContracts.pageWith(reads.row(view,
                                    !Set.of("platform", "merchant", "supplier").contains(scope), enrich)),
                                    ReadContracts.page(page), requestId));
                }
                if (request.method().equals("POST") && request.path().startsWith("/api/suppliers/")
                        && request.path().endsWith("/api-key")) {
                    String supplierId = request.path().substring("/api/suppliers/".length(),
                            request.path().length() - "/api-key".length());
                    if (supplierId.isEmpty() || supplierId.contains("/"))
                        throw new BusinessException("NOT_FOUND");
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.ROTATE, suppliers.rotateApiKey(actor, supplierId), requestId));
                }
                if (request.method().equals("GET") && request.path().equals("/api/reports/supplier-reconciliation")) {
                    Instant from = parseOptionalInstant(request.query().get("from"));
                    Instant to = parseOptionalInstant(request.query().get("to"));
                    var report = queries.supplierReconciliation(actor, request.query().get("merchantId"),
                            request.query().get("supplierId"), from, to);
                    if ("csv".equalsIgnoreCase(request.query().get("format"))) {
                        byte[] csv = queries.supplierReconciliationCsv(report).getBytes(StandardCharsets.UTF_8);
                        return completeSuccess(request, actorId, requestId, startNanos,
                                new Response(200, "text/csv; charset=utf-8", csv,
                                        Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff",
                                                "Content-Disposition",
                                                "attachment; filename=\"supplier-reconciliation.csv\"")));
                    }
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.REPORT, report, requestId));
                }
                if (request.method().equals("GET") && request.path().startsWith("/api/resources/")) {
                    String[] parts = request.path().substring(15).split("/");
                    if (parts.length != 2)
                        throw new BusinessException("NOT_FOUND");
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(queries.resource(actor, parts[0], parts[1],
                                    aggregate -> (HttpData) reads.resource(ReadView.of(parts[0]), false)
                                            .apply(aggregate),
                                    reads.trade::from, ReadModelMapper::from), requestId));
                }
                if (request.method().equals("POST") && request.path().equals("/api/pickup-code/lookup")) {
                    var payload = caseSupport.codec.decode(request.body(), ScalarRequests.PickupLookup.class);
                    if (payload == null)
                        throw new IllegalArgumentException("Missing pickup lookup payload");
                    String merchantId = fulfillment.verifyPickupAccessForLookup(actor, payload.merchantId());
                    var preview = executePickupProtected(actor.userId(), request.remoteAddress(), merchantId,
                            () -> fulfillment.lookupPickupByCode(actor, merchantId, payload.code()));
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.LOOKUP, preview, requestId));
                }
                if (request.method().equals("GET") && request.path().startsWith("/api/pickup-code/"))
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.PICKUP_CODE,
                                    Map.of("code", fulfillment.pickupCode(actor, request.path().substring(17))),
                                    requestId));
                if (request.method().equals("GET") && request.path().startsWith("/api/orders/")
                        && request.path().endsWith("/aftersales-pools")) {
                    String orderId = request.path().substring("/api/orders/".length(),
                            request.path().length() - "/aftersales-pools".length());
                    if (orderId.isBlank() || orderId.contains("/"))
                        throw new BusinessException("NOT_FOUND");
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.AFTER_SALES_POOLS, queries.afterSalesPools(actor, orderId), requestId));
                }
                if (request.method().equals("GET") && request.path().startsWith("/api/shipments/")
                        && request.path().endsWith("/tracking")) {
                    String sid = request.path().substring("/api/shipments/".length(),
                            request.path().length() - "/tracking".length());
                    if (sid.isBlank() || sid.contains("/"))
                        throw new BusinessException("NOT_FOUND");
                    if (logistics == null)
                        throw new BusinessException("LOGISTICS_TRACKING_NOT_CONFIGURED");
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.TRACK, logistics.shipmentTracking(actor, sid), requestId));
                }
                if (request.method().equals("POST") && request.path().equals("/api/waybills/issue")) {
                    if (logistics == null)
                        throw new BusinessException("WAYBILL_NOT_CONFIGURED");
                    var payload = caseSupport.codec.decode(request.body(), ScalarRequests.WaybillIssue.class);
                    var result = logistics.issueWaybill(actor, request.headers().get("idempotency-key"), payload);
                    return completeSuccess(request, actorId, requestId, startNanos,
                            okCommand(SpecialContract.WAYBILL, result, requestId, txScope.outcome()));
                }
                if (request.method().equals("GET") && request.path().startsWith("/api/order-media/")) {
                    String[] parts = request.path().substring("/api/order-media/".length()).split("/");
                    if (parts.length != 2)
                        throw new BusinessException("NOT_FOUND");
                    var file = evidenceCases.orderProductEvidence(actor, parts[0], parts[1]);
                    return completeSuccess(request, actorId, requestId, startNanos,
                            new Response(200, file.mediaType(), evidenceCases.readBlob(file),
                                    Map.of("Cache-Control", "private, no-store", "X-Content-Type-Options", "nosniff")));
                }
                if (request.method().equals("GET") && request.path().startsWith("/api/evidence/")) {
                    var evidence = evidenceCases.authorizedEvidence(actor, request.path().substring(14));
                    var headers = new LinkedHashMap<String, String>();
                    headers.put("Cache-Control", "no-store");
                    headers.put("X-Content-Type-Options", "nosniff");
                    if (evidence.mediaType().equals("application/pdf"))
                        headers.put("Content-Disposition", "attachment; filename=\"" + evidence.id() + ".pdf\"");
                    return completeSuccess(request, actorId, requestId, startNanos,
                            new Response(200, evidence.mediaType(), evidenceCases.readBlob(evidence), headers));
                }
                if (request.method().equals("POST") && request.path().startsWith("/api/commands/")) {
                    String cmdName = request.path().substring(14);
                    var handler = handlers.get(cmdName);
                    if (handler == null)
                        throw new BusinessException("NOT_FOUND");
                    if (cmdName.equals("evidence.upload") && !routePreflighted) {
                        uploadLimits.acquire(actor.userId(), UPLOAD_LIMIT_PER_MIN);
                        uploadIpLimits.acquire(normalizeIpKey(request.remoteAddress()), UPLOAD_IP_LIMIT_PER_MIN);
                    }
                    if (cmdName.equals("finance.reconcile") && !routePreflighted) {
                        reconcileLimits.acquire(actor.userId(), RECONCILE_LIMIT_PER_MIN);
                        reconcileIpLimits.acquire(normalizeIpKey(request.remoteAddress()), RECONCILE_IP_LIMIT_PER_MIN);
                    }
                    Object payload = handler.decodeRequest(caseSupport.codec, request.body());
                    if (cmdName.equals("shipment.pickup")) {
                        if (!(payload instanceof ScalarRequests.Pickup pickupCmd))
                            throw new IllegalArgumentException("Missing pickup payload");
                        String merchantId = fulfillment.verifyPickupAccessForShipment(actor, pickupCmd.shipmentId());
                        HttpData out = executePickupProtected(actor.userId(), request.remoteAddress(), merchantId,
                                () -> handler.invoke(actor, request.headers().get("idempotency-key"), pickupCmd));
                        return completeSuccess(request, actorId, requestId, startNanos,
                                okCommand(out, requestId, txScope.outcome()));
                    }
                    HttpData out = handler.invoke(actor, request.headers().get("idempotency-key"), payload);
                    return completeSuccess(request, actorId, requestId, startNanos,
                            okCommand(out, requestId, txScope.outcome()));
                }
                if (request.method().equals("POST") && request.path().equals("/api/admin/run-jobs")) {
                    maintenance.requireAdministrator(actor);
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.JOBS,
                                    Map.of("expiredOrders", jobs.expire(), "deliveredEvents", jobs.dispatch(),
                                            "wechatSweep",
                                            wechat != null
                                                    ? wechat.sweep()
                                                    : Map.of("checked", 0, "failures", 0, "abnormalRefunds", 0),
                                            "wechatShippingSweep",
                                            wechatShipping != null
                                                    ? wechatShipping.sweep()
                                                    : Map.of("synced", 0, "failed", 0, "skipped", 0)),
                                    requestId));
                }
                if (request.method().equals("GET") && request.path().equals("/api/admin/pii-encryption-status")) {
                    var st = maintenance.encryptionStatus(actor);
                    var out = new LinkedHashMap<String, Object>(8);
                    out.put("sensitiveTypeCount", st.sensitiveTypeCount());
                    out.put("unencryptedCount", st.unencryptedCount());
                    out.put("staleKeyCount", st.staleKeyCount());
                    out.put("activeKeyId", st.activeKeyId());
                    out.put("allowPlaintextRead", st.allowPlaintextRead());
                    out.put("fullyEncrypted", st.fullyEncrypted());
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.PII, out, requestId));
                }
                if (request.method().equals("POST") && request.path().equals("/api/admin/reencrypt-pii")) {
                    maintenance.requireAdministrator(actor);
                    int batchLimit = parseReencryptBatchLimit(request);
                    var rotation = maintenance.reencrypt(actor, batchLimit);
                    var out = new LinkedHashMap<String, Object>(8);
                    out.put("reencrypted", rotation.reencrypted());
                    out.put("activeKeyId", rotation.activeKeyId());
                    out.put("batchLimit", rotation.batchLimit());
                    out.put("remainingUnencrypted", rotation.remainingUnencrypted());
                    out.put("remainingStaleKey", rotation.remainingStaleKey());
                    return completeSuccess(request, actorId, requestId, startNanos,
                            ok(SpecialContract.REENCRYPT, out, requestId));
                }
                throw new BusinessException("NOT_FOUND");
            } catch (BusinessException requestFailure) {
                int st = status(requestFailure.code());
                var fields = requestFields(requestId, request, actorId, st, requestFailure.code(), startNanos);
                logRejection(requestFailure, st, fields);
                return withRequestId(
                        commandWrite
                                ? commandError(st, requestFailure.code(), requestId,
                                        txScope.outcome().txOutcome().name())
                                : error(st, requestFailure.code(), requestId),
                        requestId);
            } catch (IllegalArgumentException e) {
                caseSupport.log.warn("http.invalid_request",
                        requestFields(requestId, request, actorId, 400, "INVALID_REQUEST", startNanos));
                return withRequestId(
                        commandWrite
                                ? commandError(400, "INVALID_REQUEST", requestId, CaseSupport.TxOutcome.UNKNOWN.name())
                                : error(400, "INVALID_REQUEST", requestId),
                        requestId);
            } catch (RuntimeException e) {
                var fields = requestFields(requestId, request, actorId, 500, "INTERNAL_ERROR", startNanos);
                caseSupport.log.error("http.internal_error", fields, e);
                return withRequestId(
                        commandWrite
                                ? commandError(500, "INTERNAL_ERROR", requestId, CaseSupport.TxOutcome.UNKNOWN.name())
                                : error(500, "INTERNAL_ERROR", requestId),
                        requestId);
            }
        }
    }

    private Object authenticateUserWithProtection(String normLogin, String rawLogin, String rawPassword) {
        if (normLogin.isEmpty()) {
            return identity.login(rawLogin, rawPassword);
        }
        var permit = authAccountFailureLimiter.reserve("acct:" + normLogin, MAX_AUTH_ACCOUNT_FAILURES);
        boolean authFailed = false;
        try {
            return identity.login(rawLogin, rawPassword);
        } catch (BusinessException ex) {
            if ("INVALID_CREDENTIALS".equals(ex.code()) || "ACCOUNT_DISABLED".equals(ex.code())) {
                authFailed = true;
            }
            throw ex;
        } finally {
            if (!authFailed) {
                permit.release();
            }
        }
    }

    private String authenticateSupplierWithProtection(String ipKey, String rawSupplierId, String rawApiKey) {
        String pairKey = ipKey + "|" + normalizeSupplierKey(rawSupplierId);
        var pairPermit = supplierAuthPairFailures.reserve(pairKey, MAX_SUPPLIER_AUTH_PAIR_FAILURES);
        LruRateLimiter.SlidingFailureBucket.Permit ipPermit = null;
        boolean authFailed = false;
        try {
            ipPermit = supplierAuthIpFailures.reserve(ipKey, MAX_SUPPLIER_AUTH_IP_FAILURES);
            return fulfillment.authenticateSupplierApi(rawSupplierId, rawApiKey);
        } catch (BusinessException ex) {
            if ("UNAUTHORIZED".equals(ex.code())) {
                authFailed = true;
            }
            throw ex;
        } finally {
            if (!authFailed) {
                pairPermit.release();
                if (ipPermit != null) {
                    ipPermit.release();
                }
            }
        }
    }

    private <T> T executePickupProtected(String userId, String remoteAddress, String merchantId, Supplier<T> action) {
        String actorKey = userId + "|" + merchantId;
        String ipKey = normalizeIpKey(remoteAddress) + "|" + merchantId;
        var actorPermit = pickupActorFailures.reserve(actorKey, MAX_PICKUP_ACTOR_FAILURES);
        LruRateLimiter.SlidingFailureBucket.Permit ipPermit = null;
        boolean invalidCode = false;
        try {
            ipPermit = pickupIpFailures.reserve(ipKey, MAX_PICKUP_IP_FAILURES);
            return action.get();
        } catch (BusinessException ex) {
            if ("INVALID_PICKUP_CODE".equals(ex.code())) {
                invalidCode = true;
            }
            throw ex;
        } finally {
            if (!invalidCode) {
                actorPermit.release();
                if (ipPermit != null) {
                    ipPermit.release();
                }
            }
        }
    }

    private static boolean exceedsUtf8Bytes(String body, int maxBytes) {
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

    private static String normalizeIpKey(String remoteAddress) {
        if (remoteAddress == null || remoteAddress.isBlank()) {
            return "unknown";
        }
        return LruRateLimiter.boundedKey(remoteAddress.strip());
    }

    private static String normalizeLoginKey(String login) {
        if (login == null) {
            return "";
        }
        String normalized = login.strip().toLowerCase(Locale.ROOT);
        return normalized.length() <= 96 ? normalized : LruRateLimiter.boundedKey(normalized);
    }

    private static String normalizeSupplierKey(String supplierId) {
        if (supplierId == null || supplierId.isBlank()) {
            return "missing";
        }
        String normalized = supplierId.strip();
        return normalized.length() <= 96 ? normalized : LruRateLimiter.boundedKey(normalized);
    }

    private Response completeSuccess(Request r, String actorId, String requestId, long startNanos, Response res) {
        caseSupport.log.info("http.request", requestFields(requestId, r, actorId, res.status(), "OK", startNanos));
        return withRequestId(res, requestId);
    }

    private int parseReencryptBatchLimit(Request request) {
        Integer queryVal = null;
        String rawQuery = request.query() != null ? request.query().get("batchLimit") : null;
        if (rawQuery != null && !rawQuery.isBlank()) {
            queryVal = Integer.parseInt(rawQuery.strip());
        }
        Integer bodyVal = null;
        if (request.body() != null && !request.body().isBlank()) {
            DedicatedRequests.ReencryptPiiRequest req = caseSupport.codec.decode(request.body(),
                    DedicatedRequests.ReencryptPiiRequest.class);
            bodyVal = req.batchLimit();
        }
        if (queryVal != null && bodyVal != null && !queryVal.equals(bodyVal)) {
            throw new IllegalArgumentException("Conflicting batchLimit in query and body");
        }
        return bodyVal != null ? bodyVal : (queryVal != null ? queryVal : 200);
    }

    private static Response withRequestId(Response res, String requestId) {
        var headers = new LinkedHashMap<String, String>(res.headers());
        headers.put("X-Request-Id", requestId);
        return new Response(res.status(), res.contentType(), res.body(), Collections.unmodifiableMap(headers));
    }

    private static String resolveRequestId(Request r) {
        return resolveRequestId(r.headers());
    }

    private static String resolveRequestId(Map<String, String> headers) {
        if (headers != null) {
            String incoming = headers.get("x-request-id");
            if (incoming != null) {
                String trimmed = incoming.strip();
                if (trimmed.length() >= 8 && trimmed.length() <= 64 && trimmed.matches("[A-Za-z0-9._-]+"))
                    return trimmed;
            }
        }
        return UUID.randomUUID().toString();
    }

    private static boolean safeCheck(java.util.function.BooleanSupplier supplier) {
        try {
            return supplier.getAsBoolean();
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static long elapsedMillis(long startNanos) {
        return Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
    }

    private void logRejection(BusinessException failure, int status, Map<String, Object> fields) {
        var conflict = retryableConflict(failure);
        if (conflict != null) {
            fields.put("dbSqlState", conflict.sqlState());
            fields.put("dbVendorCode", conflict.vendorCode());
            fields.put("dbAttempts", conflict.attempts());
            fields.put("dbCleanupFailures", conflict.cleanupFailures());
            caseSupport.log.warn("http.business_rejected", fields);
        } else if (status >= 500 || status == 429) {
            caseSupport.log.warn("http.business_rejected", fields);
        } else {
            caseSupport.log.info("http.request", fields);
        }
    }

    private static DatabaseRetryableConflict retryableConflict(BusinessException failure) {
        if (failure instanceof DatabaseRetryableConflict conflict)
            return conflict;
        // Receipt authorization or fingerprint rejection retains the original write conflict here.
        for (var suppressed : failure.getSuppressed())
            if (suppressed instanceof DatabaseRetryableConflict conflict)
                return conflict;
        return null;
    }

    private static Map<String, Object> requestFields(String requestId, Request r, String actorId, int status,
            String code, long startNanos) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("requestId", requestId);
        fields.put("method", r.method());
        fields.put("path", r.path());
        fields.put("actorId", actorId == null ? "anonymous" : actorId);
        fields.put("status", status);
        fields.put("code", code);
        fields.put("latencyMs", elapsedMillis(startNanos));
        return fields;
    }

    private String token(Request r) {
        String auth = r.headers().getOrDefault("authorization", "");
        if (!auth.startsWith("Bearer "))
            throw new BusinessException("UNAUTHORIZED");
        return auth.substring(7);
    }

    private Response ok(HttpData value, String id) {
        return json(200, HttpEnvelope.success(id, value));
    }

    private Response okCommand(HttpData value, String id, CaseSupport.CommandExecutionOutcome outcome) {
        var resolved = outcome != null && outcome.txOutcome() == CaseSupport.TxOutcome.COMMITTED
                ? outcome
                : CaseSupport.CommandExecutionOutcome.committed(false);
        return json(200, HttpEnvelope.commandSuccess(id, value, resolved.txOutcome().name(), resolved.replayed()));
    }

    private Response ok(SpecialContract endpoint, Object source, String id) {
        return ok(endpoint.response, source, id);
    }

    private Response okCommand(SpecialContract endpoint, Object source, String id,
            CaseSupport.CommandExecutionOutcome outcome) {
        var resolved = outcome != null && outcome.txOutcome() == CaseSupport.TxOutcome.COMMITTED
                ? outcome
                : CaseSupport.CommandExecutionOutcome.committed(false);
        return json(200, HttpEnvelope.commandProject(id, endpoint.response, source,
                resolved.txOutcome().name(), resolved.replayed()));
    }

    private Response ok(ResponseShape shape, Object source, String id) {
        return json(200, HttpEnvelope.project(id, shape, source));
    }

    private Instant parseOptionalInstant(String raw) {
        if (raw == null || raw.isBlank())
            return null;
        try {
            return Instant.parse(raw.strip());
        } catch (Exception e) {
            throw new BusinessException("INVALID_INSTANT");
        }
    }

    private Response error(int status, String code, String id) {
        return json(status, HttpEnvelope.error(id, code));
    }

    private Response commandError(int status, String code, String id, String txOutcome) {
        return json(status, HttpEnvelope.commandError(id, code, txOutcome));
    }

    private Response json(int status, HttpEnvelope envelope) {
        return new Response(status, "application/json; charset=utf-8",
                envelope.encode(caseSupport.codec),
                Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"));
    }

    public static int httpStatus(String errorCode) {
        if (errorCode.equals("INVALID_REQUEST"))
            return 400;
        if (errorCode.equals("REQUEST_TOO_LARGE"))
            return 413;
        if (errorCode.equals("INTERNAL_ERROR"))
            return 500;
        return businessStatus(errorCode);
    }

    private int status(String code) {
        return businessStatus(code);
    }

    private static int businessStatus(String code) {
        if (code.equals("RATE_LIMITED"))
            return 429;
        if (Set.of("UNAUTHORIZED", "INVALID_CREDENTIALS").contains(code))
            return 401;
        if (code.equals("NOT_FOUND"))
            return 404;
        if (code.contains("FORBIDDEN") || code.equals("MAKER_CHECKER_REQUIRED") || code.equals("ACCOUNT_DISABLED")
                || code.equals("SUPPLIER_DISABLED") || code.equals("PC_STOREFRONT_DISABLED"))
            return 403;
        if (code.contains("CONFLICT") || code.contains("REPREVIEW") || code.equals("OUT_OF_STOCK")
                || code.equals("IDEMPOTENCY_CONFLICT") || code.equals("ACCOUNT_HAS_ACTIVE_OBLIGATIONS")
                || code.equals("LAST_ADMIN_CANNOT_BE_REMOVED")
                || code.equals("MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE"))
            return 409;
        if (code.endsWith("NOT_CONFIGURED") || code.equals("PAYMENT_CHANNEL_NOT_ENABLED"))
            return 503;
        return 422;
    }
}
