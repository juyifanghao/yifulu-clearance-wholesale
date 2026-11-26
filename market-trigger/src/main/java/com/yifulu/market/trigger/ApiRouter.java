package com.yifulu.market.trigger;
import com.yifulu.market.api.Transport.*;
import com.yifulu.market.cases.*;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
/** 无框架路由内核；Spring MVC 与 JDK 验收服务器使用同一鉴权、命令和查询实现。 */
public final class ApiRouter {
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

    private final CaseSupport s;
    private final IdentityCases identity;
    private final FulfillmentCases fulfillment;
    private final SupplierCases suppliers;
    private final OperationsCases operations;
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
    public record PaymentReference(String paymentId) {}
    public record RefundReference(String refundId) {}
    /** 仅演示：outcome=SUCCESS|CLOSED|FAIL|PAYERROR。 */
    public record SimulatedPayment(String paymentId, String outcome) {}
    private static final long PICKUP_WINDOW_MS = 5 * 60 * 1000L;
    private static final int MAX_PICKUP_FAILURES = 8;
    private final Map<String, CommandSpec<?>> handlers = new LinkedHashMap<>();
    private final ConcurrentHashMap<String, Window> authLimits = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Window> uploadLimits = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, List<Long>> pickupIpFailures = new ConcurrentHashMap<>();
    private record Window(long minute, int count) {}
    public record Credentials(String login, String password) {}
    public record WechatCode(String code) {}
    public ApiRouter(CaseSupport s, IdentityCases identity, FulfillmentCases fulfillment, OperationsCases operations,
            QueryFacade queries, ReliabilityJobs jobs, CommandCatalog catalog) {
        this(s, identity, fulfillment, new SupplierCases(s), operations, queries, jobs, catalog);
    }
    public ApiRouter(CaseSupport s, IdentityCases identity, FulfillmentCases fulfillment, SupplierCases suppliers,
            OperationsCases operations, QueryFacade queries, ReliabilityJobs jobs, CommandCatalog catalog) {
        this.s = s;
        this.identity = identity;
        this.fulfillment = fulfillment;
        this.suppliers = suppliers;
        this.operations = operations;
        this.queries = queries;
        this.jobs = jobs;
        for (var spec : catalog.commands())
            if (handlers.putIfAbsent(spec.name(), spec) != null)
                throw new IllegalArgumentException("Duplicate command " + spec.name());
    }
    public Map<String, Class<?>> commandTypes() {
        var types = new TreeMap<String, Class<?>>();
        handlers.forEach((k, v) -> types.put(k, v.type()));
        return types;
    }
    public Response handle(Request r) {
        String requestId = resolveRequestId(r);
        long startNanos = System.nanoTime();
        String actorId = "anonymous";
        try {
            if (r.body() != null && r.body().length() > 4_000_000) {
                s.log.warn("http.payload_too_large",
                        requestFields(requestId, r, actorId, 413, "REQUEST_TOO_LARGE", startNanos));
                return withRequestId(error(413, "REQUEST_TOO_LARGE", requestId), requestId);
            }
            if (r.method().equals("POST") && r.path().startsWith("/api/wechat/notify/")) {
                if (wechat == null)
                    throw new BusinessException("WECHAT_PAY_NOT_CONFIGURED");
                wechat.notification(r.path().substring(19), r.headers(), r.body());
                return completeSuccess(r, actorId, requestId, startNanos,
                        new Response(204, "application/json", new byte[0], Map.of()));
            }
            if (r.method().equals("POST") && r.path().equals("/api/supplier-api/shipments")) {
                rateLimit(r.remoteAddress());
                var payload = s.codec.decode(r.body(), Commands.SupplierApiShip.class);
                var shipment = fulfillment.supplierApiShip(r.headers().get("x-supplier-id"),
                        r.headers().get("x-supplier-key"), payload);
                return completeSuccess(r, actorId, requestId, startNanos, ok(shipment, requestId));
            }
            if (r.path().startsWith("/api/auth/")) {
                rateLimit(r.remoteAddress());
                Object result;
                if (r.method().equals("POST") && r.path().equals("/api/auth/register")) {
                    var c = s.codec.decode(r.body(), Credentials.class);
                    result = identity.register(c.login(), c.password());
                } else if (r.method().equals("POST") && r.path().equals("/api/auth/login")) {
                    var c = s.codec.decode(r.body(), Credentials.class);
                    result = identity.login(c.login(), c.password());
                } else if (r.method().equals("POST") && r.path().equals("/api/auth/wechat")) {
                    result = identity.wechat(s.codec.decode(r.body(), WechatCode.class).code());
                } else if (r.method().equals("POST") && r.path().equals("/api/auth/logout")) {
                    identity.logout(token(r));
                    result = Map.of("loggedOut", true);
                } else
                    throw new BusinessException("NOT_FOUND");
                return completeSuccess(r, actorId, requestId, startNanos, ok(result, requestId));
            }
            if (r.method().equals("GET") && r.path().equals("/api/health")) {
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
                health.put("liveMode", s.settings.liveMode());
                health.put("testPayments", s.settings.testPaymentEnabled());
                health.put("bankTransfer", s.settings.bankTransferEnabled());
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
                int httpStatus = allUp ? 200 : 503;
                if (!allUp) {
                    s.log.warn("http.health_degraded", Map.of(
                            "requestId", requestId,
                            "storageStatus", storageUp ? "UP" : "DOWN",
                            "diskStatus", diskUp ? "UP" : "DOWN",
                            "schedulerStatus", schedulerUp ? "UP" : "DOWN",
                            "latencyMs", elapsedMillis(startNanos)));
                }
                return withRequestId(
                        json(httpStatus,
                                Map.of("requestId", requestId, "data",
                                        sanitize(s.codec.parse(s.codec.encode(health))))),
                        requestId);
            }
            if (r.method().equals("GET") && r.path().equals("/api/categories"))
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(queries.categories(r.query().get("scene")), requestId));
            if (r.method().equals("GET") && r.path().startsWith("/api/shops/"))
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(queries.shop(r.path().substring("/api/shops/".length())), requestId));
            if (r.method().equals("GET") && r.path().equals("/api/catalog"))
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(queries.catalog(r.query().get("scene"), r.query().get("category"), r.query().get("saleMode"),
                                r.query().get("spuId"), r.query().get("q"), r.query().get("merchantId"),
                                r.query().get("cursor")), requestId));
            if (r.method().equals("GET") && r.path().startsWith("/api/catalog/"))
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(queries.detail(r.path().substring("/api/catalog/".length())), requestId));
            if (r.method().equals("GET") && r.path().startsWith("/api/media/")) {
                String[] parts = r.path().substring(11).split("/");
                if (parts.length != 2)
                    throw new BusinessException("NOT_FOUND");
                var e = operations.publicProductEvidence(parts[0], parts[1]);
                return completeSuccess(r, actorId, requestId, startNanos,
                        new Response(200, e.mediaType(), operations.readBlob(e),
                                Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff")));
            }
            // 演示模拟支付入口：仅模拟器装配时开放，未启用时一律 404。
            if (r.path().startsWith("/api/wechat/simulator/") && (wechat == null || !wechat.simulator()))
                throw new BusinessException("NOT_FOUND");
            Actor actor = identity.authenticate(token(r));
            actorId = actor.userId();
            if (r.method().equals("POST") && r.path().startsWith("/api/wechat/")) {
                if (wechat == null)
                    throw new BusinessException("WECHAT_PAY_NOT_CONFIGURED");
                Object result;
                switch (r.path()) {
                    case "/api/wechat/simulator/pay" -> {
                        var c = s.codec.decode(r.body(), SimulatedPayment.class);
                        result = wechat.simulate(actor, c.paymentId(), c.outcome());
                    }
                    case "/api/wechat/prepay" ->
                        result = wechat.prepare(actor, s.codec.decode(r.body(), PaymentReference.class).paymentId());
                    case "/api/wechat/query" ->
                        result = wechat.query(actor, s.codec.decode(r.body(), PaymentReference.class).paymentId());
                    case "/api/wechat/close" ->
                        result = wechat.close(actor, s.codec.decode(r.body(), PaymentReference.class).paymentId());
                    case "/api/wechat/refund" -> result = wechat.executeRefund(actor,
                            s.codec.decode(r.body(), RefundReference.class).refundId());
                    default -> throw new BusinessException("NOT_FOUND");
                }
                return completeSuccess(r, actorId, requestId, startNanos, ok(result, requestId));
            }
            if (r.method().equals("GET") && r.path().equals("/api/me"))
                return completeSuccess(r, actorId, requestId, startNanos, ok(queries.me(actor), requestId));
            if (r.method().equals("GET") && r.path().equals("/api/dashboard"))
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(queries.dashboard(actor, r.query().get("scope"), r.query().get("merchantId"),
                                r.query().get("window")), requestId));
            if (r.method().equals("GET") && r.path().equals("/api/cart"))
                return completeSuccess(r, actorId, requestId, startNanos, ok(queries.cartView(actor), requestId));
            if (r.method().equals("GET") && r.path().equals("/api/query"))
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(queries.list(actor, r.query().getOrDefault("view", "orders"),
                                r.query().getOrDefault("scope", "buyer"), r.query().get("merchantId"),
                                r.query().get("supplierId"), r.query().get("cursor"), r.query().get("state"),
                                r.query().get("orderId"), "true".equalsIgnoreCase(r.query().get("enrich"))),
                                requestId));
            if (r.method().equals("POST") && r.path().startsWith("/api/suppliers/") && r.path().endsWith("/api-key")) {
                String supplierId = r.path().substring("/api/suppliers/".length(),
                        r.path().length() - "/api-key".length());
                if (supplierId.isEmpty() || supplierId.contains("/"))
                    throw new BusinessException("NOT_FOUND");
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(suppliers.rotateApiKey(actor, supplierId), requestId));
            }
            if (r.method().equals("GET") && r.path().equals("/api/reports/supplier-reconciliation")) {
                Instant from = parseOptionalInstant(r.query().get("from"));
                Instant to = parseOptionalInstant(r.query().get("to"));
                var report = queries.supplierReconciliation(actor, r.query().get("merchantId"),
                        r.query().get("supplierId"), from, to);
                if ("csv".equalsIgnoreCase(r.query().get("format"))) {
                    byte[] csv = queries.supplierReconciliationCsv(report).getBytes(StandardCharsets.UTF_8);
                    return completeSuccess(r, actorId, requestId, startNanos,
                            new Response(200, "text/csv; charset=utf-8", csv,
                                    Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff",
                                            "Content-Disposition",
                                            "attachment; filename=\"supplier-reconciliation.csv\"")));
                }
                return completeSuccess(r, actorId, requestId, startNanos, ok(report, requestId));
            }
            if (r.method().equals("GET") && r.path().startsWith("/api/resources/")) {
                String[] parts = r.path().substring(15).split("/");
                if (parts.length != 2)
                    throw new BusinessException("NOT_FOUND");
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(queries.resource(actor, parts[0], parts[1]), requestId));
            }
            if (r.method().equals("POST") && r.path().equals("/api/pickup-code/lookup")) {
                checkPickupIpLimit(r.remoteAddress());
                var payload = s.codec.decode(r.body(), Commands.PickupLookup.class);
                try {
                    var preview = fulfillment.lookupPickupByCode(actor, payload.merchantId(), payload.code());
                    clearPickupIpFailures(r.remoteAddress());
                    return completeSuccess(r, actorId, requestId, startNanos, ok(preview, requestId));
                } catch (BusinessException ex) {
                    if (ex.code().equals("INVALID_PICKUP_CODE"))
                        recordPickupIpFailure(r.remoteAddress());
                    throw ex;
                }
            }
            if (r.method().equals("GET") && r.path().startsWith("/api/pickup-code/"))
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(Map.of("code", fulfillment.pickupCode(actor, r.path().substring(17))), requestId));
            if (r.method().equals("GET") && r.path().startsWith("/api/shipments/") && r.path().endsWith("/tracking")) {
                String sid = r.path().substring("/api/shipments/".length(), r.path().length() - "/tracking".length());
                if (sid.isBlank() || sid.contains("/"))
                    throw new BusinessException("NOT_FOUND");
                if (logistics == null)
                    throw new BusinessException("LOGISTICS_TRACKING_NOT_CONFIGURED");
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(logistics.shipmentTracking(actor, sid), requestId));
            }
            if (r.method().equals("POST") && r.path().equals("/api/waybills/issue")) {
                if (logistics == null)
                    throw new BusinessException("WAYBILL_NOT_CONFIGURED");
                var payload = s.codec.decode(r.body(), Commands.WaybillIssue.class);
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(logistics.issueWaybill(actor, payload), requestId));
            }
            if (r.method().equals("GET") && r.path().startsWith("/api/order-media/")) {
                String[] parts = r.path().substring("/api/order-media/".length()).split("/");
                if (parts.length != 2)
                    throw new BusinessException("NOT_FOUND");
                var file = operations.orderProductEvidence(actor, parts[0], parts[1]);
                return completeSuccess(r, actorId, requestId, startNanos,
                        new Response(200, file.mediaType(), operations.readBlob(file),
                                Map.of("Cache-Control", "private, no-store", "X-Content-Type-Options", "nosniff")));
            }
            if (r.method().equals("GET") && r.path().startsWith("/api/evidence/")) {
                var evidence = operations.authorizedEvidence(actor, r.path().substring(14));
                var headers = new LinkedHashMap<String, String>();
                headers.put("Cache-Control", "no-store");
                headers.put("X-Content-Type-Options", "nosniff");
                if (evidence.mediaType().equals("application/pdf"))
                    headers.put("Content-Disposition", "attachment; filename=\"" + evidence.id() + ".pdf\"");
                return completeSuccess(r, actorId, requestId, startNanos,
                        new Response(200, evidence.mediaType(), operations.readBlob(evidence), headers));
            }
            if (r.method().equals("POST") && r.path().startsWith("/api/commands/")) {
                String cmdName = r.path().substring(14);
                var handler = handlers.get(cmdName);
                if (handler == null)
                    throw new BusinessException("NOT_FOUND");
                if (cmdName.equals("evidence.upload"))
                    rateLimitWindow(uploadLimits, actor.userId(), 60);
                boolean isPickupCmd = cmdName.equals("shipment.pickup");
                if (isPickupCmd)
                    checkPickupIpLimit(r.remoteAddress());
                Object payload = s.codec.decode(r.body(), handler.type());
                try {
                    Object out = handler.invoke(actor, r.headers().get("idempotency-key"), payload);
                    if (isPickupCmd)
                        clearPickupIpFailures(r.remoteAddress());
                    return completeSuccess(r, actorId, requestId, startNanos, ok(out, requestId));
                } catch (BusinessException ex) {
                    if (isPickupCmd && ex.code().equals("INVALID_PICKUP_CODE"))
                        recordPickupIpFailure(r.remoteAddress());
                    throw ex;
                }
            }
            if (r.method().equals("POST") && r.path().equals("/api/admin/run-jobs")) {
                s.uow.readOnly(tx -> {
                    s.role(tx, actor, "ADMIN");
                    return null;
                });
                return completeSuccess(r, actorId, requestId, startNanos,
                        ok(Map.of("expiredOrders", jobs.expire(), "deliveredEvents", jobs.dispatch(), "wechatSweep",
                                wechat != null ? wechat.sweep() : Map.of("checked", 0, "failures", 0),
                                "wechatShippingSweep",
                                wechatShipping != null
                                        ? wechatShipping.sweep()
                                        : Map.of("synced", 0, "failed", 0, "skipped", 0)),
                                requestId));
            }
            throw new BusinessException("NOT_FOUND");
        } catch (BusinessException e) {
            int st = status(e.code());
            var fields = requestFields(requestId, r, actorId, st, e.code(), startNanos);
            if (st >= 500 || st == 429) {
                s.log.warn("http.business_rejected", fields);
            } else {
                s.log.info("http.request", fields);
            }
            return withRequestId(error(st, e.code(), requestId), requestId);
        } catch (IllegalArgumentException e) {
            s.log.warn("http.invalid_request",
                    requestFields(requestId, r, actorId, 400, "INVALID_REQUEST", startNanos));
            return withRequestId(error(400, "INVALID_REQUEST", requestId), requestId);
        } catch (RuntimeException e) {
            var fields = requestFields(requestId, r, actorId, 500, "INTERNAL_ERROR", startNanos);
            s.log.error("http.internal_error", fields, e);
            return withRequestId(error(500, "INTERNAL_ERROR", requestId), requestId);
        }
    }
    private Response completeSuccess(Request r, String actorId, String requestId, long startNanos, Response res) {
        s.log.info("http.request", requestFields(requestId, r, actorId, res.status(), "OK", startNanos));
        return withRequestId(res, requestId);
    }
    private static Response withRequestId(Response res, String requestId) {
        var headers = new LinkedHashMap<String, String>(res.headers());
        headers.put("X-Request-Id", requestId);
        return new Response(res.status(), res.contentType(), res.body(), Collections.unmodifiableMap(headers));
    }
    private static String resolveRequestId(Request r) {
        if (r.headers() != null) {
            String incoming = r.headers().get("x-request-id");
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
    private void rateLimit(String remote) {
        rateLimitWindow(authLimits, remote == null ? "unknown" : remote, 60);
    }
    private void rateLimitWindow(ConcurrentHashMap<String, Window> map, String key, int maxPerMinute) {
        long minute = s.clock.instant().getEpochSecond() / 60;
        if (map.size() >= 10000) {
            map.entrySet().removeIf(e -> e.getValue().minute() < minute - 1);
            if (map.size() >= 10000) {
                var it = map.keySet().iterator();
                int drop = map.size() - 8000;
                while (it.hasNext() && drop-- > 0) {
                    it.next();
                    it.remove();
                }
            }
        }
        var limit = map.compute(key, (k,
                v) -> v == null || v.minute() != minute ? new Window(minute, 1) : new Window(minute, v.count() + 1));
        if (limit.count() > maxPerMinute)
            throw new BusinessException("RATE_LIMITED");
    }
    private void checkPickupIpLimit(String remote) {
        String key = remote == null ? "unknown" : remote;
        long nowMs = s.clock.instant().toEpochMilli();
        var list = pickupIpFailures.get(key);
        if (list == null)
            return;
        synchronized (list) {
            list.removeIf(ts -> nowMs - ts >= PICKUP_WINDOW_MS);
            if (list.size() >= MAX_PICKUP_FAILURES)
                throw new BusinessException("RATE_LIMITED");
        }
    }
    private void recordPickupIpFailure(String remote) {
        String key = remote == null ? "unknown" : remote;
        long nowMs = s.clock.instant().toEpochMilli();
        if (pickupIpFailures.size() >= 10000) {
            pickupIpFailures.entrySet().removeIf(e -> {
                synchronized (e.getValue()) {
                    e.getValue().removeIf(ts -> nowMs - ts >= PICKUP_WINDOW_MS);
                    return e.getValue().isEmpty();
                }
            });
            if (pickupIpFailures.size() >= 10000) {
                var it = pickupIpFailures.keySet().iterator();
                int drop = pickupIpFailures.size() - 8000;
                while (it.hasNext() && drop-- > 0) {
                    it.next();
                    it.remove();
                }
            }
        }
        var list = pickupIpFailures.computeIfAbsent(key, ignored -> new ArrayList<>());
        synchronized (list) {
            list.removeIf(ts -> nowMs - ts >= PICKUP_WINDOW_MS);
            list.add(nowMs);
        }
    }
    private void clearPickupIpFailures(String remote) {
        pickupIpFailures.remove(remote == null ? "unknown" : remote);
    }
    private Response ok(Object value, String id) {
        return json(200, Map.of("requestId", id, "data", sanitize(s.codec.parse(s.codec.encode(value)))));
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
    private Object sanitize(Object value) {
        if (value instanceof Map<?, ?> map) {
            var result = new LinkedHashMap<String, Object>();
            map.forEach((k, v) -> {
                if (!Set.of("passwordHash", "openId", "pickupHash", "storageKey", "resultJson", "apiKeyHash")
                        .contains(k))
                    result.put((String) k, sanitize(v));
            });
            return result;
        }
        if (value instanceof List<?> list)
            return list.stream().map(this::sanitize).toList();
        return value;
    }
    private Response error(int status, String code, String id) {
        return json(status, Map.of("requestId", id, "code", code, "message", code));
    }
    private Response json(int status, Object value) {
        return new Response(status, "application/json; charset=utf-8",
                s.codec.encode(value).getBytes(StandardCharsets.UTF_8),
                Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"));
    }
    private int status(String code) {
        if (code.equals("RATE_LIMITED"))
            return 429;
        if (Set.of("UNAUTHORIZED", "INVALID_CREDENTIALS").contains(code))
            return 401;
        if (code.equals("NOT_FOUND"))
            return 404;
        if (code.contains("FORBIDDEN") || code.equals("MAKER_CHECKER_REQUIRED") || code.equals("ACCOUNT_DISABLED")
                || code.equals("SUPPLIER_DISABLED"))
            return 403;
        if (code.contains("CONFLICT") || code.contains("REPREVIEW") || code.equals("OUT_OF_STOCK")
                || code.equals("IDEMPOTENCY_CONFLICT"))
            return 409;
        if (code.endsWith("NOT_CONFIGURED") || code.endsWith("NOT_ENABLED")
                || code.equals("PAYMENT_CHANNEL_NOT_ENABLED"))
            return 503;
        return 422;
    }
}
