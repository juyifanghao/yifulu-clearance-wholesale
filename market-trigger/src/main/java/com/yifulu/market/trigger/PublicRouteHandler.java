package com.yifulu.market.trigger;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.cases.QueryFacade;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.Settings;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/**
 * 公开（会话鉴权前）路由处理器：承载微信异步回调、供应商发货 API、账号认证、健康探测、公开目录与媒体下载。
 */
final class PublicRouteHandler {
    record DispatchResult(Response response, boolean logRequest) {
        static DispatchResult withAccessLog(Response response) {
            return new DispatchResult(response, true);
        }

        static DispatchResult withoutAccessLog(Response response) {
            return new DispatchResult(response, false);
        }
    }

    private final ReadOnlyCaseRuntime runtime;
    private final IdentityCases identity;
    private final FulfillmentCases fulfillment;
    private final EvidenceCases evidenceCases;
    private final QueryFacade queries;
    private final ApiRateLimiters rateLimiters;

    private ApiRouter.HealthProbe healthProbe = ApiRouter.HealthProbe.ALWAYS_UP;
    private WechatPaymentCases wechat;
    private WechatShippingSyncCases wechatShipping;
    private LogisticsQueryCases logistics;

    PublicRouteHandler(ReadOnlyCaseRuntime runtime, IdentityCases identity, FulfillmentCases fulfillment,
            EvidenceCases evidenceCases, QueryFacade queries, ApiRateLimiters rateLimiters) {
        this.runtime = runtime;
        this.identity = identity;
        this.fulfillment = fulfillment;
        this.evidenceCases = evidenceCases;
        this.queries = queries;
        this.rateLimiters = rateLimiters;
    }

    void enableHealthProbe(ApiRouter.HealthProbe probe) {
        this.healthProbe = probe == null ? ApiRouter.HealthProbe.ALWAYS_UP : probe;
    }

    void enableWechat(WechatPaymentCases service) {
        this.wechat = service;
    }

    void enableWechatShipping(WechatShippingSyncCases service) {
        this.wechatShipping = service;
    }

    void enableLogistics(LogisticsQueryCases service) {
        this.logistics = service;
    }

    boolean isWechatSimulatorEnabled() {
        return wechat != null && wechat.simulator();
    }

    DispatchResult dispatch(Request request, String requestId, long startNanos, Consumer<String> onActorResolved) {
        String method = request.method();
        String path = request.path();
        if ("POST".equals(method) && path.startsWith("/api/wechat/notify/")) {
            return DispatchResult.withAccessLog(
                    wechatNotify(path.substring("/api/wechat/notify/".length()), request.headers(), request.body()));
        }
        if ("POST".equals(method) && "/api/supplier-api/shipments".equals(path)) {
            return DispatchResult.withAccessLog(supplierApiShipment(
                    request.headers(), request.body(), request.remoteAddress(), requestId, onActorResolved));
        }
        if (path.startsWith("/api/auth/")) {
            return DispatchResult.withAccessLog(handleAuthRoute(request, requestId));
        }
        if ("GET".equals(method) && "/api/health".equals(path)) {
            return DispatchResult.withoutAccessLog(health(requestId, startNanos));
        }
        if ("GET".equals(method) && "/api/categories".equals(path)) {
            return DispatchResult.withAccessLog(categories(request.query().get("scene"), requestId));
        }
        if ("GET".equals(method) && path.startsWith("/api/shops/")) {
            return DispatchResult.withAccessLog(handleShopRoute(path, requestId));
        }
        if ("GET".equals(method) && "/api/catalog".equals(path)) {
            return DispatchResult.withAccessLog(catalog(
                    request.query().get("scene"),
                    request.query().get("category"),
                    request.query().get("saleMode"),
                    request.query().get("spuId"),
                    request.query().get("q"),
                    request.query().get("merchantId"),
                    request.query().get("cursor"),
                    requestId));
        }
        if ("GET".equals(method) && path.startsWith("/api/catalog/")) {
            return DispatchResult.withAccessLog(
                    catalogDetail(path.substring("/api/catalog/".length()), requestId));
        }
        if ("GET".equals(method) && path.startsWith("/api/media/")) {
            String[] parts = path.substring("/api/media/".length()).split("/");
            if (parts.length != 2) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            return DispatchResult.withAccessLog(publicMedia(parts[0], parts[1]));
        }
        // 演示模拟支付入口：仅模拟器装配时开放，未启用时一律 404。
        if (path.startsWith("/api/wechat/simulator/") && !isWechatSimulatorEnabled()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return null;
    }

    Response categories(String scene, String requestId) {
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.CATEGORIES, queries.categories(scene), requestId);
    }

    Response shop(String merchantId, String requestId) {
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.SHOP, queries.shop(merchantId), requestId);
    }

    Response shopLogo(String merchantId) {
        if (merchantId == null || merchantId.isBlank() || merchantId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        var evidence = evidenceCases.publicShopLogoEvidence(merchantId);
        return new Response(200, evidence.mediaType(), evidenceCases.readBlob(evidence),
                Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"));
    }

    Response catalog(String scene, String category, String saleMode, String spuId, String q, String merchantId,
            String cursor, String requestId) {
        var catalogPage = queries.catalog(scene, category, saleMode, spuId, q, merchantId, cursor);
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.CATALOG, catalogPage, requestId);
    }

    Response catalogDetail(String listingId, String requestId) {
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.DETAIL, queries.detail(listingId), requestId);
    }

    Response publicMedia(String listingId, String evidenceId) {
        if (listingId == null || listingId.isEmpty() || evidenceId == null || evidenceId.isEmpty()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        var evidence = evidenceCases.publicProductEvidence(listingId, evidenceId);
        return new Response(200, evidence.mediaType(), evidenceCases.readBlob(evidence),
                Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"));
    }

    Response wechatNotify(String accountKey, Map<String, String> headers, String body) {
        if (wechat == null) {
            throw new BusinessException(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        }
        wechat.notification(accountKey, headers, body);
        return new Response(204, "application/json", new byte[0], Map.of());
    }

    Response supplierApiShipment(Map<String, String> headers, String body, String remoteAddress, String requestId,
            Consumer<String> onActorResolved) {
        String supplierId = headers == null ? null : headers.get("x-supplier-id");
        String supplierKey = headers == null ? null : headers.get("x-supplier-key");
        String ipKey = rateLimiters.acquireSupplierShipIngress(remoteAddress, supplierId);
        String verifiedSupplierId = rateLimiters.executeSupplierAuthProtected(ipKey, supplierId,
                () -> fulfillment.authenticateSupplierApi(supplierId, supplierKey));
        onActorResolved.accept("supplier:" + verifiedSupplierId);
        rateLimiters.acquireSupplierShipVerified(verifiedSupplierId);
        var payload = runtime.codec().decode(body, ScalarRequests.SupplierApiShip.class);
        var shipment = fulfillment.supplierApiShip(verifiedSupplierId, supplierKey, payload);
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.SHIP, shipment, requestId);
    }

    Response register(Map<String, String> headers, String body, String remoteAddress, String requestId) {
        String ipKey = rateLimiters.acquireAuthIp(remoteAddress);
        if (!runtime.settings().pcStorefrontEnabled()) {
            String authHeader = headers == null ? null : headers.get("authorization");
            String bearer = authHeader != null && authHeader.startsWith("Bearer ")
                    ? authHeader.substring(7).strip()
                    : "";
            identity.authorizeRegistration(bearer);
        }
        var credentials = runtime.codec().decode(body, DedicatedRequests.Credentials.class);
        if (credentials == null) {
            throw new IllegalArgumentException("Invalid credentials payload");
        }
        String normalizedLogin = ApiRateLimiters.normalizeLoginKey(credentials.login());
        rateLimiters.acquireAuthAccount(ipKey, normalizedLogin);
        Object result = identity.register(credentials.login(), credentials.password());
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.REGISTER, result, requestId);
    }

    Response login(String body, String remoteAddress, String requestId) {
        String ipKey = rateLimiters.acquireAuthIp(remoteAddress);
        var credentials = runtime.codec().decode(body, DedicatedRequests.Credentials.class);
        if (credentials == null) {
            throw new IllegalArgumentException("Invalid credentials payload");
        }
        String normalizedLogin = ApiRateLimiters.normalizeLoginKey(credentials.login());
        rateLimiters.acquireAuthAccount(ipKey, normalizedLogin);
        Object result = rateLimiters.executeAuthLoginProtected(normalizedLogin,
                () -> identity.login(credentials.login(), credentials.password()));
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.LOGIN, result, requestId);
    }

    Response wechatLogin(String body, String remoteAddress, String requestId) {
        rateLimiters.acquireAuthIp(remoteAddress);
        var wechatCode = runtime.codec().decode(body, DedicatedRequests.WechatCode.class);
        Object result = identity.wechat(wechatCode.code());
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.WECHAT_LOGIN, result, requestId);
    }

    Response logout(Map<String, String> headers, String remoteAddress, String requestId) {
        rateLimiters.acquireAuthIp(remoteAddress);
        identity.logout(HttpStatusMapper.bearerToken(headers));
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.LOGOUT, Map.of("loggedOut", true), requestId);
    }

    Response health(String requestId, long startNanos) {
        boolean storageUp = safeCheck(healthProbe::storageHealthy);
        boolean diskUp = safeCheck(healthProbe::diskHealthy);
        boolean schedulerUp = safeCheck(healthProbe::schedulerHealthy);
        boolean allUp = storageUp && diskUp && schedulerUp;
        boolean wechatSim = wechat != null && wechat.simulator();
        Settings settings = runtime.settings();
        var health = new LinkedHashMap<String, Object>();
        health.put("status", allUp ? "UP" : "DOWN");
        health.put("storageStatus", storageUp ? "UP" : "DOWN");
        health.put("diskStatus", diskUp ? "UP" : "DOWN");
        health.put("schedulerStatus", schedulerUp ? "UP" : "DOWN");
        health.put("liveMode", settings.liveMode());
        health.put("testPayments", settings.testPaymentEnabled());
        health.put("bankTransfer", settings.bankTransferEnabled());
        if (settings.bankTransferEnabled()) {
            health.put("bankPayee", settings.bankPayeeDisclosure());
        }
        health.put("wechatLogin", identity.wechatLoginConfigured());
        health.put("wechatPayments", wechat != null && !wechatSim);
        health.put("wechatPaySimulator", wechatSim);
        health.put("wechatPayMode", wechat == null ? "DISABLED" : wechatSim ? "SIMULATOR" : "WECHAT_V3");
        boolean wxShipSim = wechatShipping != null && wechatShipping.simulator();
        boolean wxShipUp = wechatShipping != null && wechatShipping.configured();
        health.put("wechatShippingUpload", wxShipUp);
        health.put("wechatShippingSimulator", wxShipSim);
        health.put("wechatShippingMode", !wxShipUp ? "DISABLED" : wxShipSim ? "SIMULATOR" : "WECHAT_API");
        health.put("logisticsTrackingProvider", logistics == null ? "NONE" : logistics.trackingProvider());
        health.put("logisticsTrackingConfigured", logistics != null && logistics.trackingConfigured());
        health.put("waybillProvider", logistics == null ? "NONE" : logistics.waybillProvider());
        health.put("waybillConfigured", logistics != null && logistics.waybillConfigured());
        health.put("enabledScenes", settings.enabledSceneNames());
        health.put("allowedSellerTypes", settings.allowedSellerTypeNames());
        health.put("pcStorefrontEnabled", settings.pcStorefrontEnabled());
        int httpStatus = allUp ? 200 : 503;
        if (!allUp) {
            runtime.log().warn("http.health_degraded", Map.of(
                    "requestId", requestId,
                    "storageStatus", storageUp ? "UP" : "DOWN",
                    "diskStatus", diskUp ? "UP" : "DOWN",
                    "schedulerStatus", schedulerUp ? "UP" : "DOWN",
                    "latencyMs", HttpStatusMapper.elapsedMillis(startNanos)));
        }
        return HttpStatusMapper.json(runtime.codec(), httpStatus,
                HttpEnvelope.project(requestId, SpecialContract.HEALTH.response, health));
    }

    private Response handleShopRoute(String path, String requestId) {
        String rest = path.substring("/api/shops/".length());
        if (rest.endsWith("/logo")) {
            String merchantId = rest.substring(0, rest.length() - "/logo".length());
            return shopLogo(merchantId);
        }
        return shop(rest, requestId);
    }

    private Response handleAuthRoute(Request request, String requestId) {
        String method = request.method();
        String path = request.path();
        if ("POST".equals(method) && "/api/auth/register".equals(path)) {
            return register(request.headers(), request.body(), request.remoteAddress(), requestId);
        }
        if ("POST".equals(method) && "/api/auth/login".equals(path)) {
            return login(request.body(), request.remoteAddress(), requestId);
        }
        if ("POST".equals(method) && "/api/auth/wechat".equals(path)) {
            return wechatLogin(request.body(), request.remoteAddress(), requestId);
        }
        if ("POST".equals(method) && "/api/auth/logout".equals(path)) {
            return logout(request.headers(), request.remoteAddress(), requestId);
        }
        rateLimiters.acquireAuthIp(request.remoteAddress());
        throw new BusinessException(CommonErrorCode.NOT_FOUND);
    }

    private static boolean safeCheck(BooleanSupplier supplier) {
        try {
            return supplier.getAsBoolean();
        } catch (RuntimeException ex) {
            return false;
        }
    }
}
