package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.ClosedOrderResponseDTO;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.DedicatedRequests;
import com.yifulu.market.api.dto.PickupCodeResponseDTO;
import com.yifulu.market.api.dto.PickupPreviewResponseDTO;
import com.yifulu.market.api.dto.ReadResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.SupplierApiKeyResponseDTO;
import com.yifulu.market.cases.ActorAuthorization;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.LogisticsQueryCases;
import com.yifulu.market.cases.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.SupplierCases;
import com.yifulu.market.cases.WechatPaymentCases;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.CommandResponseMapper;
import com.yifulu.market.trigger.ReadModelMapper;
import com.yifulu.market.trigger.SpecialResponseMapper;
import com.yifulu.market.trigger.TradeResponseMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Objects;
import java.util.Optional;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/** 微信支付/回调、供应商发货 API 与密钥轮换、自提核销及物流电子面单/轨迹原生强类型控制器（13 条端点）。 */
@RestController
public class WechatLogisticsController {
    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final IdentityCases identity;
    private final FulfillmentCases fulfillment;
    private final SupplierCases suppliers;
    private final ApiRateLimiters rateLimiters;
    private final TradeResponseMapper trade;
    private final WechatPaymentCases wechat;
    private final LogisticsQueryCases logistics;

    public WechatLogisticsController(
            ActorAuthorization authorization,
            ReadOnlyCaseRuntime runtime,
            IdentityCases identity,
            FulfillmentCases fulfillment,
            SupplierCases suppliers,
            ApiRateLimiters rateLimiters,
            Optional<WechatPaymentCases> wechat,
            Optional<LogisticsQueryCases> logistics) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.identity = Objects.requireNonNull(identity, "identity");
        this.fulfillment = Objects.requireNonNull(fulfillment, "fulfillment");
        this.suppliers = Objects.requireNonNull(suppliers, "suppliers");
        this.rateLimiters = Objects.requireNonNull(rateLimiters, "rateLimiters");
        this.trade = new TradeResponseMapper(runtime.codec());
        this.wechat = wechat.orElse(null);
        this.logistics = logistics.orElse(null);
    }

    @PostMapping("/api/wechat/notify/{accountKey}")
    public ResponseEntity<Void> wechatNotify(
            @PathVariable String accountKey,
            @RequestBody(required = false) String rawBody,
            HttpServletRequest request) {
        requireWechatConfigured();
        wechat.notification(accountKey, RequestContext.extractHeaders(request), rawBody == null ? "" : rawBody);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/wechat/simulator/pay")
    public CommandResponses.PaymentOrder wechatSimulatePay(
            @RequestBody DedicatedRequests.SimulatedPayment payload, HttpServletRequest request) {
        if (wechat == null || !wechat.simulator()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        Actor actor = resolveAuthenticatedActor(request);
        return CommandResponseMapper.from(wechat.simulate(actor, payload.paymentId(), payload.outcome()));
    }

    @PostMapping("/api/wechat/prepay")
    public ReadResponses.Prepay wechatPrepay(
            Actor actor, @RequestBody DedicatedRequests.PaymentReference payload) {
        requireWechatConfigured();
        return ReadModelMapper.from(wechat.prepare(actor, payload.paymentId()));
    }

    @PostMapping("/api/wechat/query")
    public CommandResponses.PaymentOrder wechatQuery(
            Actor actor, @RequestBody DedicatedRequests.PaymentReference payload) {
        requireWechatConfigured();
        return CommandResponseMapper.from(wechat.query(actor, payload.paymentId()));
    }

    @PostMapping("/api/wechat/close")
    public ClosedOrderResponseDTO wechatClose(
            Actor actor, @RequestBody DedicatedRequests.PaymentReference payload) {
        requireWechatConfigured();
        var closed = wechat.close(actor, payload.paymentId());
        return trade.closedOrder(authorization, runtime, actor, closed);
    }

    @PostMapping("/api/wechat/refund")
    public CommandResponses.RefundOrder wechatRefund(
            Actor actor, @RequestBody DedicatedRequests.RefundReference payload) {
        requireWechatConfigured();
        return CommandResponseMapper.from(wechat.executeRefund(actor, payload.refundId()));
    }

    @CommandEndpoint("wechat.refundAbnormalResolve")
    @PostMapping("/api/wechat/refund-abnormal-resolve")
    public CommandResponses.RefundOrder wechatResolveAbnormalRefund(
            Actor actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody DedicatedRequests.AbnormalRefundResolution payload) {
        requireWechatConfigured();
        var result = wechat.resolveAbnormalRefund(
                actor,
                idempotencyKey,
                payload.refundId(),
                payload.offlineReference(),
                payload.amountCents(),
                payload.refundedAt());
        return CommandResponseMapper.from(result);
    }

    @PostMapping("/api/supplier-api/shipments")
    public CommandResponses.Shipment supplierApiShipment(
            @RequestHeader(value = "X-Supplier-Id", required = false) String supplierId,
            @RequestHeader(value = "X-Supplier-Key", required = false) String supplierKey,
            @RequestBody ScalarRequests.SupplierApiShip payload,
            HttpServletRequest request) {
        String clientIp = RequestContext.resolveClientIp(request);
        String ipKey = RequestContext.isPreflightVerified(request)
                ? ApiRateLimiters.normalizeIpKey(clientIp)
                : rateLimiters.acquireSupplierShipIngress(clientIp, supplierId);
        String verifiedSupplierId = rateLimiters.executeSupplierAuthProtected(
                ipKey, supplierId, () -> fulfillment.authenticateSupplierApi(supplierId, supplierKey));
        RequestContext.setActorIdOverride(request, "supplier:" + verifiedSupplierId);
        rateLimiters.acquireSupplierShipVerified(verifiedSupplierId);
        return CommandResponseMapper.from(fulfillment.supplierApiShip(verifiedSupplierId, supplierKey, payload));
    }

    @PostMapping("/api/suppliers/{supplierId}/api-key")
    public SupplierApiKeyResponseDTO rotateSupplierApiKey(Actor actor, @PathVariable String supplierId) {
        if (supplierId == null || supplierId.isEmpty() || supplierId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        return SpecialResponseMapper.toSupplierApiKey(suppliers.rotateApiKey(actor, supplierId));
    }

    @PostMapping("/api/pickup-code/lookup")
    public PickupPreviewResponseDTO lookupPickupCode(
            Actor actor, @RequestBody ScalarRequests.PickupLookup payload, HttpServletRequest request) {
        String merchantId = fulfillment.verifyPickupAccessForLookup(actor, payload.merchantId());
        var preview = rateLimiters.executePickupProtected(
                actor.userId(),
                RequestContext.resolveClientIp(request),
                merchantId,
                () -> fulfillment.lookupPickupByCode(actor, merchantId, payload.code()));
        return SpecialResponseMapper.toPickupPreview(preview);
    }

    @GetMapping("/api/pickup-code/{shipmentId}")
    public PickupCodeResponseDTO pickupCode(Actor actor, @PathVariable String shipmentId) {
        return new PickupCodeResponseDTO(fulfillment.pickupCode(actor, shipmentId));
    }

    @GetMapping("/api/shipments/{shipmentId}/tracking")
    public ReadResponses.TrackingResult shipmentTracking(Actor actor, @PathVariable String shipmentId) {
        if (shipmentId == null || shipmentId.isBlank() || shipmentId.contains("/")) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        if (logistics == null) {
            throw new BusinessException(FulfillmentErrorCode.LOGISTICS_TRACKING_NOT_CONFIGURED);
        }
        return ReadModelMapper.from(logistics.shipmentTracking(actor, shipmentId));
    }

    @CommandEndpoint("waybills.issue")
    @PostMapping("/api/waybills/issue")
    public ReadResponses.WaybillResult issueWaybill(
            Actor actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody ScalarRequests.WaybillIssue payload) {
        if (logistics == null) {
            throw new BusinessException(FulfillmentErrorCode.WAYBILL_NOT_CONFIGURED);
        }
        return ReadModelMapper.from(logistics.issueWaybill(actor, idempotencyKey, payload));
    }

    private void requireWechatConfigured() {
        if (wechat == null) {
            throw new BusinessException(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        }
    }

    private Actor resolveAuthenticatedActor(HttpServletRequest request) {
        var cached = RequestContext.getActor(request);
        if (cached.isPresent()) {
            return cached.get();
        }
        Actor authenticated = identity.authenticate(RequestContext.extractBearerToken(request));
        RequestContext.setActor(request, authenticated);
        return authenticated;
    }
}
