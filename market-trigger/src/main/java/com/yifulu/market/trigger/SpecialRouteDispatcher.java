package com.yifulu.market.trigger;

import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.types.CommonErrorCode;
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
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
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
            return handleWechatRoute(request, actor, requestId, commandWrite, txOutcomeSupplier);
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

    private Response handleWechatRoute(Request request, Actor actor, String requestId, boolean commandWrite,
            Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
        if (wechat == null) {
            throw new BusinessException(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        }
        Object result;
        switch (request.path()) {
            case "/api/wechat/simulator/pay" -> {
                var payload = runtime.codec().decode(request.body(), DedicatedRequests.SimulatedPayment.class);
                result = wechat.simulate(actor, payload.paymentId(), payload.outcome());
            }
            case "/api/wechat/prepay" -> result = wechat.prepare(actor,
                    runtime.codec().decode(request.body(), DedicatedRequests.PaymentReference.class).paymentId());
            case "/api/wechat/query" -> result = wechat.query(actor,
                    runtime.codec().decode(request.body(), DedicatedRequests.PaymentReference.class).paymentId());
            case "/api/wechat/close" -> {
                var closed = wechat.close(actor,
                        runtime.codec().decode(request.body(), DedicatedRequests.PaymentReference.class).paymentId());
                result = reads.trade.closedOrder(authorization, runtime, actor, closed);
            }
            case "/api/wechat/refund" -> result = wechat.executeRefund(actor,
                    runtime.codec().decode(request.body(), DedicatedRequests.RefundReference.class).refundId());
            case "/api/wechat/refund-abnormal-resolve" -> {
                var payload = runtime.codec().decode(request.body(),
                        DedicatedRequests.AbnormalRefundResolution.class);
                if (payload == null) {
                    throw new IllegalArgumentException("Missing abnormal refund resolution payload");
                }
                result = wechat.resolveAbnormalRefund(actor, request.headers().get("idempotency-key"),
                        payload.refundId(), payload.offlineReference(), payload.amountCents(), payload.refundedAt());
            }
            default -> throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        var contract = SpecialContract.exact(request.method(), request.path());
        return commandWrite
                ? HttpStatusMapper.okCommand(runtime.codec(), contract, result, requestId, txOutcomeSupplier.get())
                : HttpStatusMapper.ok(runtime.codec(), contract, result, requestId);
    }

    private Response dispatchAuthenticatedReads(Request request, Actor actor, String requestId) {
        if (!"GET".equals(request.method())) {
            return null;
        }
        String path = request.path();
        if ("/api/me".equals(path)) {
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.ME, queries.me(actor), requestId);
        }
        if ("/api/dashboard".equals(path)) {
            var dashboard = queries.dashboard(actor, request.query().get("scope"),
                    request.query().get("merchantId"), request.query().get("window"));
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.DASHBOARD, dashboard, requestId);
        }
        if ("/api/cart".equals(path)) {
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.CART, queries.cartView(actor), requestId);
        }
        if ("/api/command-receipts".equals(path)) {
            var receipt = queries.commandReceipt(actor, request.query().get("command"),
                    request.query().get("key"), request.query().get("quoteId"));
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.COMMAND_RECEIPT, receipt, requestId);
        }
        if ("/api/query".equals(path)) {
            String scope = request.query().getOrDefault("scope", "buyer");
            var view = ReadView.of(request.query().getOrDefault("view", "orders"));
            boolean enrich = "true".equalsIgnoreCase(request.query().get("enrich"));
            var page = queries.listForResponse(actor, view.view(), scope,
                    request.query().get("merchantId"), request.query().get("supplierId"),
                    request.query().get("cursor"), request.query().get("state"),
                    request.query().get("orderId"), enrich);
            return HttpStatusMapper.ok(runtime.codec(),
                    ReadContracts.pageWith(reads.row(view, !NON_BUYER_SCOPES.contains(scope), enrich)),
                    ReadContracts.page(page), requestId);
        }
        if ("/api/reports/supplier-reconciliation".equals(path)) {
            Instant from = parseOptionalInstant(request.query().get("from"));
            Instant to = parseOptionalInstant(request.query().get("to"));
            if ("csv".equalsIgnoreCase(request.query().get("format"))) {
                byte[] csv = queries.supplierReconciliationCsv(actor, request.query().get("merchantId"),
                        request.query().get("supplierId"), from, to).getBytes(StandardCharsets.UTF_8);
                return new Response(200, "text/csv; charset=utf-8", csv, Map.of(
                        "Cache-Control", "no-store",
                        "X-Content-Type-Options", "nosniff",
                        "Content-Disposition", "attachment; filename=\"supplier-reconciliation.csv\""));
            }
            var report = queries.supplierReconciliation(actor, request.query().get("merchantId"),
                    request.query().get("supplierId"), from, to);
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.REPORT, report, requestId);
        }
        if (path.startsWith("/api/resources/")) {
            String[] parts = path.substring(15).split("/");
            if (parts.length != 2) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            var resource = queries.resource(actor, parts[0], parts[1],
                    aggregate -> (HttpData) reads.resource(ReadView.of(parts[0]), false).apply(aggregate),
                    reads.trade::from, ReadModelMapper::from);
            return HttpStatusMapper.ok(runtime.codec(), resource, requestId);
        }
        if (path.startsWith("/api/orders/") && path.endsWith("/aftersales-pools")) {
            String orderId = path.substring("/api/orders/".length(), path.length() - "/aftersales-pools".length());
            if (orderId.isBlank() || orderId.contains("/")) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.AFTER_SALES_POOLS,
                    queries.afterSalesPools(actor, orderId), requestId);
        }
        return null;
    }

    private Response dispatchFulfillmentAndSupplierRoutes(Request request, Actor actor, String requestId,
            Supplier<CommandExecutionOutcome> txOutcomeSupplier) {
        String method = request.method();
        String path = request.path();
        if ("POST".equals(method) && path.startsWith("/api/suppliers/") && path.endsWith("/api-key")) {
            String supplierId = path.substring("/api/suppliers/".length(), path.length() - "/api-key".length());
            if (supplierId.isEmpty() || supplierId.contains("/")) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.ROTATE,
                    suppliers.rotateApiKey(actor, supplierId), requestId);
        }
        if ("POST".equals(method) && "/api/pickup-code/lookup".equals(path)) {
            var payload = runtime.codec().decode(request.body(), ScalarRequests.PickupLookup.class);
            if (payload == null) {
                throw new IllegalArgumentException("Missing pickup lookup payload");
            }
            String merchantId = fulfillment.verifyPickupAccessForLookup(actor, payload.merchantId());
            var preview = rateLimiters.executePickupProtected(actor.userId(), request.remoteAddress(), merchantId,
                    () -> fulfillment.lookupPickupByCode(actor, merchantId, payload.code()));
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.LOOKUP, preview, requestId);
        }
        if ("GET".equals(method) && path.startsWith("/api/pickup-code/")) {
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.PICKUP_CODE,
                    Map.of("code", fulfillment.pickupCode(actor, path.substring(17))), requestId);
        }
        if ("GET".equals(method) && path.startsWith("/api/shipments/") && path.endsWith("/tracking")) {
            String shipmentId = path.substring("/api/shipments/".length(), path.length() - "/tracking".length());
            if (shipmentId.isBlank() || shipmentId.contains("/")) {
                throw new BusinessException(CommonErrorCode.NOT_FOUND);
            }
            if (logistics == null) {
                throw new BusinessException(FulfillmentErrorCode.LOGISTICS_TRACKING_NOT_CONFIGURED);
            }
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.TRACK,
                    logistics.shipmentTracking(actor, shipmentId), requestId);
        }
        if ("POST".equals(method) && "/api/waybills/issue".equals(path)) {
            if (logistics == null) {
                throw new BusinessException(FulfillmentErrorCode.WAYBILL_NOT_CONFIGURED);
            }
            var payload = runtime.codec().decode(request.body(), ScalarRequests.WaybillIssue.class);
            var result = logistics.issueWaybill(actor, request.headers().get("idempotency-key"), payload);
            return HttpStatusMapper.okCommand(runtime.codec(), SpecialContract.WAYBILL, result, requestId,
                    txOutcomeSupplier.get());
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
            var file = evidenceCases.orderProductEvidence(actor, parts[0], parts[1]);
            return new Response(200, file.mediaType(), evidenceCases.readBlob(file),
                    Map.of("Cache-Control", "private, no-store", "X-Content-Type-Options", "nosniff"));
        }
        if (path.startsWith("/api/evidence/")) {
            var evidence = evidenceCases.authorizedEvidence(actor, path.substring(14));
            var headers = new LinkedHashMap<String, String>();
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            if ("application/pdf".equals(evidence.mediaType())) {
                headers.put("Content-Disposition", "attachment; filename=\"" + evidence.id() + ".pdf\"");
            }
            return new Response(200, evidence.mediaType(), evidenceCases.readBlob(evidence), headers);
        }
        return null;
    }

    private Response dispatchAdminRoutes(Request request, Actor actor, String requestId) {
        String method = request.method();
        String path = request.path();
        if ("POST".equals(method) && "/api/admin/run-jobs".equals(path)) {
            maintenance.requireAdministrator(actor);
            var jobResult = Map.of(
                    "expiredOrders", jobs.expire(),
                    "deliveredEvents", jobs.dispatch(),
                    "wechatSweep", wechat != null
                            ? wechat.sweep()
                            : Map.of("checked", 0, "failures", 0, "abnormalRefunds", 0),
                    "wechatShippingSweep", wechatShipping != null
                            ? wechatShipping.sweep()
                            : Map.of("synced", 0, "failed", 0, "skipped", 0));
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.JOBS, jobResult, requestId);
        }
        if ("GET".equals(method) && "/api/admin/pii-encryption-status".equals(path)) {
            var status = maintenance.encryptionStatus(actor);
            var out = new LinkedHashMap<String, Object>(8);
            out.put("sensitiveTypeCount", status.sensitiveTypeCount());
            out.put("unencryptedCount", status.unencryptedCount());
            out.put("staleKeyCount", status.staleKeyCount());
            out.put("activeKeyId", status.activeKeyId());
            out.put("allowPlaintextRead", status.allowPlaintextRead());
            out.put("fullyEncrypted", status.fullyEncrypted());
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.PII, out, requestId);
        }
        if ("POST".equals(method) && "/api/admin/reencrypt-pii".equals(path)) {
            maintenance.requireAdministrator(actor);
            int batchLimit = parseReencryptBatchLimit(request);
            var rotation = maintenance.reencrypt(actor, batchLimit);
            var out = new LinkedHashMap<String, Object>(8);
            out.put("reencrypted", rotation.reencrypted());
            out.put("activeKeyId", rotation.activeKeyId());
            out.put("batchLimit", rotation.batchLimit());
            out.put("remainingUnencrypted", rotation.remainingUnencrypted());
            out.put("remainingStaleKey", rotation.remainingStaleKey());
            return HttpStatusMapper.ok(runtime.codec(), SpecialContract.REENCRYPT, out, requestId);
        }
        return null;
    }

    private int parseReencryptBatchLimit(Request request) {
        Integer queryVal = null;
        String rawQuery = request.query() != null ? request.query().get("batchLimit") : null;
        if (rawQuery != null && !rawQuery.isBlank()) {
            queryVal = Integer.parseInt(rawQuery.strip());
        }
        Integer bodyVal = null;
        if (request.body() != null && !request.body().isBlank()) {
            DedicatedRequests.ReencryptPiiRequest req = runtime.codec().decode(request.body(),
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
