package com.yifulu.market.trigger;

import com.yifulu.market.api.Transport.Request;
import com.yifulu.market.api.Transport.Response;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.CommandExecutionOutcome;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.cases.PlatformMaintenanceCases;
import com.yifulu.market.cases.QueryFacade;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.ReadView;
import com.yifulu.market.cases.ReliabilityJobs;
import com.yifulu.market.cases.SupplierCases;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;

/**
 * 已认证非命令专用路由分发器：承载微信支付操作、账户/列表/资源查询、供应商密钥轮换、自提核销预览、电子面单/轨迹、受保护证据与平台运维路由。
 */
final class SpecialRouteDispatcher {
    private static final Set<String> NON_BUYER_SCOPES = Set.of("platform", "merchant", "supplier");

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final ReadContracts reads;
    private final PlatformMaintenanceCases maintenance;
    private final FulfillmentCases fulfillment;
    private final SupplierCases suppliers;
    private final EvidenceCases evidenceCases;
    private final QueryFacade queries;
    private final ReliabilityJobs jobs;
    private final ApiRateLimiters rateLimiters;

    private WechatPaymentCases wechat;
    private WechatShippingSyncCases wechatShipping;
    private LogisticsQueryCases logistics;

    SpecialRouteDispatcher(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            ReadContracts reads,
            PlatformMaintenanceCases maintenance,
            FulfillmentCases fulfillment,
            SupplierCases suppliers,
            EvidenceCases evidenceCases,
            QueryFacade queries,
            ReliabilityJobs jobs,
            ApiRateLimiters rateLimiters) {
        this.authorization = authorization;
        this.runtime = runtime;
        this.reads = reads;
        this.maintenance = maintenance;
        this.fulfillment = fulfillment;
        this.suppliers = suppliers;
        this.evidenceCases = evidenceCases;
        this.queries = queries;
        this.jobs = jobs;
        this.rateLimiters = rateLimiters;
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

    Response dispatchAuthenticated(Request request, Actor actor, String requestId, boolean commandWrite,
            Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
        if ("POST".equals(request.method()) && request.path().startsWith("/api/wechat/")) {
            return handleWechatRoute(request, actor, requestId, txOutcomeSupplier);
        }
        Response readResponse = dispatchAuthenticatedReads(request, actor, requestId);
        if (readResponse != null) {
            return readResponse;
        }
        Response opsResponse = dispatchFulfillmentAndSupplierRoutes(request, actor, requestId, txOutcomeSupplier);
        if (opsResponse != null) {
            return opsResponse;
        }
        Response mediaResponse = dispatchProtectedMediaRoutes(request, actor);
        if (mediaResponse != null) {
            return mediaResponse;
        }
        return dispatchAdminRoutes(request, actor, requestId);
    }

    private Response handleWechatRoute(Request request, Actor actor, String requestId,
            Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
        return switch (request.path()) {
            case "/api/wechat/simulator/pay" -> wechatSimulatePay(actor, request.body(), requestId);
            case "/api/wechat/prepay" -> wechatPrepay(actor, request.body(), requestId);
            case "/api/wechat/query" -> wechatQuery(actor, request.body(), requestId);
            case "/api/wechat/close" -> wechatClose(actor, request.body(), requestId);
            case "/api/wechat/refund" -> wechatRefund(actor, request.body(), requestId);
            case "/api/wechat/refund-abnormal-resolve" -> wechatResolveAbnormalRefund(
                    actor, request.headers(), request.body(), requestId, txOutcomeSupplier);
            default -> {
                requireWechatConfigured();
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
        };
    }

    Response wechatSimulatePay(Actor actor, String body, String requestId) {
        requireWechatConfigured();
        var payload = runtime.codec().decode(body, DedicatedRequests.SimulatedPayment.class);
        Object result = wechat.simulate(actor, payload.paymentId(), payload.outcome());
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.SIMULATE, result, requestId);
    }

    Response wechatPrepay(Actor actor, String body, String requestId) {
        requireWechatConfigured();
        Object result = wechat.prepare(actor,
                runtime.codec().decode(body, DedicatedRequests.PaymentReference.class).paymentId());
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.PREPAY, result, requestId);
    }

    Response wechatQuery(Actor actor, String body, String requestId) {
        requireWechatConfigured();
        Object result = wechat.query(actor,
                runtime.codec().decode(body, DedicatedRequests.PaymentReference.class).paymentId());
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.QUERY_PAYMENT, result, requestId);
    }

    Response wechatClose(Actor actor, String body, String requestId) {
        requireWechatConfigured();
        var closed = wechat.close(actor,
                runtime.codec().decode(body, DedicatedRequests.PaymentReference.class).paymentId());
        Object result = reads.trade.closedOrder(authorization, runtime, actor, closed);
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.CLOSE, result, requestId);
    }

    Response wechatRefund(Actor actor, String body, String requestId) {
        requireWechatConfigured();
        Object result = wechat.executeRefund(actor,
                runtime.codec().decode(body, DedicatedRequests.RefundReference.class).refundId());
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.REFUND, result, requestId);
    }

    Response wechatResolveAbnormalRefund(Actor actor, Map<String, String> headers, String body, String requestId,
            Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
        requireWechatConfigured();
        var payload = runtime.codec().decode(body, DedicatedRequests.AbnormalRefundResolution.class);
        if (payload == null) {
            throw new IllegalArgumentException("Missing abnormal refund resolution payload");
        }
        String idempotencyKey = headers == null ? null : headers.get("idempotency-key");
        Object result = wechat.resolveAbnormalRefund(actor, idempotencyKey, payload.refundId(),
                payload.offlineReference(), payload.amountCents(), payload.refundedAt());
        return HttpStatusMapper.okCommand(runtime.codec(), SpecialContract.ABNORMAL, result, requestId,
                txOutcomeSupplier.get());
    }

    Response me(Actor actor, String requestId) {
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.ME, queries.me(actor), requestId);
    }

    Response dashboard(Actor actor, String scope, String merchantId, String window, String requestId) {
        var dashboard = queries.dashboard(actor, scope, merchantId, window);
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.DASHBOARD, dashboard, requestId);
    }

    Response cart(Actor actor, String requestId) {
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.CART, queries.cartView(actor), requestId);
    }

    Response commandReceipt(Actor actor, String command, String key, String quoteId, String requestId) {
        var receipt = queries.commandReceipt(actor, command, key, quoteId);
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.COMMAND_RECEIPT, receipt, requestId);
    }

    Response query(Actor actor, String scopeParam, String viewParam, String merchantId, String supplierId,
            String cursor, String state, String orderId, String enrichParam, String requestId) {
        String scope = scopeParam == null ? "buyer" : scopeParam;
        var view = ReadView.of(viewParam == null ? "orders" : viewParam);
        boolean enrich = "true".equalsIgnoreCase(enrichParam);
        var page = queries.listForResponse(actor, view.view(), scope, merchantId, supplierId, cursor, state, orderId,
                enrich);
        return HttpStatusMapper.ok(runtime.codec(),
                ReadContracts.pageWith(reads.row(view, !NON_BUYER_SCOPES.contains(scope), enrich)),
                page, requestId);
    }

    Response supplierReconciliation(Actor actor, String merchantId, String supplierId, String fromParam,
            String toParam, String formatParam, String requestId) {
        Instant from = parseOptionalInstant(fromParam);
        Instant to = parseOptionalInstant(toParam);
        if ("csv".equalsIgnoreCase(formatParam)) {
            byte[] csv = queries.supplierReconciliationCsv(actor, merchantId, supplierId, from, to)
                    .getBytes(StandardCharsets.UTF_8);
            return new Response(200, "text/csv; charset=utf-8", csv, Map.of(
                    "Cache-Control", "no-store",
                    "X-Content-Type-Options", "nosniff",
                    "Content-Disposition", "attachment; filename=\"supplier-reconciliation.csv\""));
        }
        var report = queries.supplierReconciliation(actor, merchantId, supplierId, from, to);
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.REPORT, report, requestId);
    }

    Response resource(Actor actor, String view, String id, String requestId) {
        var resource = queries.resource(actor, view, id,
                aggregate -> (HttpData) reads.resource(ReadView.of(view), false).apply(aggregate),
                reads.trade::from, ReadModelMapper::from);
        return HttpStatusMapper.ok(runtime.codec(), resource, requestId);
    }

    Response afterSalesPools(Actor actor, String orderId, String requestId) {
        if (orderId == null || orderId.isBlank() || orderId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.AFTER_SALES_POOLS,
                queries.afterSalesPools(actor, orderId), requestId);
    }

    Response rotateSupplierApiKey(Actor actor, String supplierId, String requestId) {
        if (supplierId == null || supplierId.isEmpty() || supplierId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.ROTATE,
                suppliers.rotateApiKey(actor, supplierId), requestId);
    }

    Response lookupPickupCode(Actor actor, String body, String remoteAddress, String requestId) {
        var payload = runtime.codec().decode(body, ScalarRequests.PickupLookup.class);
        if (payload == null) {
            throw new IllegalArgumentException("Missing pickup lookup payload");
        }
        String merchantId = fulfillment.verifyPickupAccessForLookup(actor, payload.merchantId());
        var preview = rateLimiters.executePickupProtected(actor.userId(), remoteAddress, merchantId,
                () -> fulfillment.lookupPickupByCode(actor, merchantId, payload.code()));
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.LOOKUP, preview, requestId);
    }

    Response pickupCode(Actor actor, String shipmentId, String requestId) {
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.PICKUP_CODE,
                Map.of("code", fulfillment.pickupCode(actor, shipmentId)), requestId);
    }

    Response shipmentTracking(Actor actor, String shipmentId, String requestId) {
        if (shipmentId == null || shipmentId.isBlank() || shipmentId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        if (logistics == null) {
            throw new BusinessException(FulfillmentErrorCode.LOGISTICS_TRACKING_NOT_CONFIGURED);
        }
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.TRACK,
                logistics.shipmentTracking(actor, shipmentId), requestId);
    }

    Response issueWaybill(Actor actor, Map<String, String> headers, String body, String requestId,
            Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
        if (logistics == null) {
            throw new BusinessException(FulfillmentErrorCode.WAYBILL_NOT_CONFIGURED);
        }
        var payload = runtime.codec().decode(body, ScalarRequests.WaybillIssue.class);
        String idempotencyKey = headers == null ? null : headers.get("idempotency-key");
        var result = logistics.issueWaybill(actor, idempotencyKey, payload);
        return HttpStatusMapper.okCommand(runtime.codec(), SpecialContract.WAYBILL, result, requestId,
                txOutcomeSupplier.get());
    }

    Response orderMedia(Actor actor, String orderId, String evidenceId) {
        var file = evidenceCases.orderProductEvidence(actor, orderId, evidenceId);
        return new Response(200, file.mediaType(), evidenceCases.readBlob(file),
                Map.of("Cache-Control", "private, no-store", "X-Content-Type-Options", "nosniff"));
    }

    Response evidence(Actor actor, String id) {
        var evidence = evidenceCases.authorizedEvidence(actor, id);
        var headers = new LinkedHashMap<String, String>();
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        if ("application/pdf".equals(evidence.mediaType())) {
            headers.put("Content-Disposition", "attachment; filename=\"" + evidence.id() + ".pdf\"");
        }
        return new Response(200, evidence.mediaType(), evidenceCases.readBlob(evidence), headers);
    }

    Response adminRunJobs(Actor actor, String requestId) {
        maintenance.requireAdministrator(actor);
        var jobResult = new PlatformMaintenanceCases.AdminJobRunResult(
                jobs.expire(),
                jobs.dispatch(),
                wechat != null
                        ? wechat.sweep()
                        : Map.of("checked", 0, "failures", 0, "abnormalRefunds", 0),
                wechatShipping != null
                        ? wechatShipping.sweep()
                        : Map.of("synced", 0, "failed", 0, "skipped", 0));
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.JOBS, jobResult, requestId);
    }

    Response adminPiiEncryptionStatus(Actor actor, String requestId) {
        var status = PlatformMaintenanceCases.PiiEncryptionStatusView.from(maintenance.encryptionStatus(actor));
        return HttpStatusMapper.ok(runtime.codec(), SpecialContract.PII, status, requestId);
    }

    Response adminReencryptPii(Actor actor, String batchLimitQuery, String body, String requestId) {
        maintenance.requireAdministrator(actor);
        int batchLimit = parseReencryptBatchLimit(batchLimitQuery, body);
        return HttpStatusMapper.ok(
                runtime.codec(), SpecialContract.REENCRYPT, maintenance.reencrypt(actor, batchLimit), requestId);
    }

    private Response dispatchAuthenticatedReads(Request request, Actor actor, String requestId) {
        if (!"GET".equals(request.method())) {
            return null;
        }
        String path = request.path();
        if ("/api/me".equals(path)) {
            return me(actor, requestId);
        }
        if ("/api/dashboard".equals(path)) {
            return dashboard(actor, request.query().get("scope"), request.query().get("merchantId"),
                    request.query().get("window"), requestId);
        }
        if ("/api/cart".equals(path)) {
            return cart(actor, requestId);
        }
        if ("/api/command-receipts".equals(path)) {
            return commandReceipt(actor, request.query().get("command"), request.query().get("key"),
                    request.query().get("quoteId"), requestId);
        }
        if ("/api/query".equals(path)) {
            return query(actor, request.query().get("scope"), request.query().get("view"),
                    request.query().get("merchantId"), request.query().get("supplierId"),
                    request.query().get("cursor"), request.query().get("state"),
                    request.query().get("orderId"), request.query().get("enrich"), requestId);
        }
        if ("/api/reports/supplier-reconciliation".equals(path)) {
            return supplierReconciliation(actor, request.query().get("merchantId"),
                    request.query().get("supplierId"), request.query().get("from"),
                    request.query().get("to"), request.query().get("format"), requestId);
        }
        if (path.startsWith("/api/resources/")) {
            String[] parts = path.substring("/api/resources/".length()).split("/");
            if (parts.length != 2) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            return resource(actor, parts[0], parts[1], requestId);
        }
        if (path.startsWith("/api/orders/") && path.endsWith("/aftersales-pools")) {
            String orderId = path.substring("/api/orders/".length(), path.length() - "/aftersales-pools".length());
            return afterSalesPools(actor, orderId, requestId);
        }
        return null;
    }

    private Response dispatchFulfillmentAndSupplierRoutes(Request request, Actor actor, String requestId,
            Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
        String method = request.method();
        String path = request.path();
        if ("POST".equals(method) && path.startsWith("/api/suppliers/") && path.endsWith("/api-key")) {
            String supplierId = path.substring("/api/suppliers/".length(), path.length() - "/api-key".length());
            return rotateSupplierApiKey(actor, supplierId, requestId);
        }
        if ("POST".equals(method) && "/api/pickup-code/lookup".equals(path)) {
            return lookupPickupCode(actor, request.body(), request.remoteAddress(), requestId);
        }
        if ("GET".equals(method) && path.startsWith("/api/pickup-code/")) {
            return pickupCode(actor, path.substring("/api/pickup-code/".length()), requestId);
        }
        if ("GET".equals(method) && path.startsWith("/api/shipments/") && path.endsWith("/tracking")) {
            String shipmentId = path.substring("/api/shipments/".length(), path.length() - "/tracking".length());
            return shipmentTracking(actor, shipmentId, requestId);
        }
        if ("POST".equals(method) && "/api/waybills/issue".equals(path)) {
            return issueWaybill(actor, request.headers(), request.body(), requestId, txOutcomeSupplier);
        }
        return null;
    }

    private Response dispatchProtectedMediaRoutes(Request request, Actor actor) {
        if (!"GET".equals(request.method())) {
            return null;
        }
        String path = request.path();
        if (path.startsWith("/api/order-media/")) {
            String[] parts = path.substring("/api/order-media/".length()).split("/");
            if (parts.length != 2) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            return orderMedia(actor, parts[0], parts[1]);
        }
        if (path.startsWith("/api/evidence/")) {
            return evidence(actor, path.substring("/api/evidence/".length()));
        }
        return null;
    }

    private Response dispatchAdminRoutes(Request request, Actor actor, String requestId) {
        String method = request.method();
        String path = request.path();
        if ("POST".equals(method) && "/api/admin/run-jobs".equals(path)) {
            return adminRunJobs(actor, requestId);
        }
        if ("GET".equals(method) && "/api/admin/pii-encryption-status".equals(path)) {
            return adminPiiEncryptionStatus(actor, requestId);
        }
        if ("POST".equals(method) && "/api/admin/reencrypt-pii".equals(path)) {
            String rawQuery = request.query() != null ? request.query().get("batchLimit") : null;
            return adminReencryptPii(actor, rawQuery, request.body(), requestId);
        }
        return null;
    }

    private void requireWechatConfigured() {
        if (wechat == null) {
            throw new BusinessException(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        }
    }

    private int parseReencryptBatchLimit(String rawQuery, String body) {
        Integer queryVal = null;
        if (rawQuery != null && !rawQuery.isBlank()) {
            queryVal = Integer.parseInt(rawQuery.strip());
        }
        Integer bodyVal = null;
        if (body != null && !body.isBlank()) {
            DedicatedRequests.ReencryptPiiRequest req = runtime.codec().decode(body,
                    DedicatedRequests.ReencryptPiiRequest.class);
            bodyVal = req.batchLimit();
        }
        if (queryVal != null && bodyVal != null && !queryVal.equals(bodyVal)) {
            throw new IllegalArgumentException("Conflicting batchLimit in query and body");
        }
        return bodyVal != null ? bodyVal : (queryVal != null ? queryVal : 200);
    }

    private static Instant parseOptionalInstant(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(raw.strip());
        } catch (Exception ex) {
            throw new BusinessException(CommonErrorCode.INVALID_INSTANT);
        }
    }
}
