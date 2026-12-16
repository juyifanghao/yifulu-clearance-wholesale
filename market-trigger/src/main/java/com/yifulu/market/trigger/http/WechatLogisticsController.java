package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.fulfillment.PickupLookupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipmentResponseDTO;
import com.yifulu.market.api.dto.fulfillment.SupplierApiShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.TrackingResultResponseDTO;
import com.yifulu.market.api.dto.fulfillment.WaybillIssueRequestDTO;
import com.yifulu.market.api.dto.fulfillment.WaybillResultResponseDTO;
import com.yifulu.market.api.dto.payment.AbnormalRefundResolutionRequestDTO;
import com.yifulu.market.api.dto.payment.NativePrepayResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentOrderResponseDTO;
import com.yifulu.market.api.dto.payment.PaymentReferenceRequestDTO;
import com.yifulu.market.api.dto.payment.PrepayResponseDTO;
import com.yifulu.market.api.dto.payment.RefundOrderResponseDTO;
import com.yifulu.market.api.dto.payment.RefundReferenceRequestDTO;
import com.yifulu.market.api.dto.payment.SimulatedPaymentRequestDTO;
import jakarta.validation.Valid;
import com.yifulu.market.api.dto.trade.ClosedOrderResponseDTO;
import com.yifulu.market.api.dto.fulfillment.PickupCodeResponseDTO;
import com.yifulu.market.api.dto.fulfillment.PickupPreviewResponseDTO;
import com.yifulu.market.api.dto.merchant.SupplierApiKeyResponseDTO;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.identity.IdentityCases;
import com.yifulu.market.cases.fulfillment.LogisticsQueryCases;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.cases.merchant.SupplierCases;
import com.yifulu.market.cases.payment.WechatPaymentCases;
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

/** 微信支付/回调、供应商发货 API 与密钥轮换、自提核销及物流电子面单/轨迹原生强类型控制器（14 条端点）。 */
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
    public PaymentOrderResponseDTO wechatSimulatePay(
            @Valid @RequestBody SimulatedPaymentRequestDTO payload, HttpServletRequest request) {
        if (wechat == null || !wechat.enabled() || !wechat.simulator()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        Actor actor = resolveAuthenticatedActor(request);
        return CommandResponseMapper.from(wechat.simulate(actor, payload.paymentId(), payload.outcome()));
    }

    @PostMapping("/api/wechat/prepay")
    public PrepayResponseDTO wechatPrepay(
            Actor actor, @Valid @RequestBody PaymentReferenceRequestDTO payload) {
        requireWechatConfigured();
        return ReadModelMapper.from(wechat.prepare(actor, payload.paymentId()));
    }

    @PostMapping("/api/wechat/native-prepay")
    public NativePrepayResponseDTO wechatNativePrepay(
            Actor actor, @Valid @RequestBody PaymentReferenceRequestDTO payload) {
        requireWechatConfigured();
        return wechat.prepareNative(actor, payload.paymentId());
    }

    @PostMapping("/api/wechat/query")
    public PaymentOrderResponseDTO wechatQuery(
            Actor actor, @Valid @RequestBody PaymentReferenceRequestDTO payload) {
        requireWechatConfigured();
        return CommandResponseMapper.from(wechat.query(actor, payload.paymentId()));
    }

    @PostMapping("/api/wechat/close")
    public ClosedOrderResponseDTO wechatClose(
            Actor actor, @Valid @RequestBody PaymentReferenceRequestDTO payload) {
        requireWechatConfigured();
        var closed = wechat.close(actor, payload.paymentId());
        return trade.closedOrder(authorization, runtime, actor, closed);
    }

    @PostMapping("/api/wechat/refund")
    public RefundOrderResponseDTO wechatRefund(
            Actor actor, @Valid @RequestBody RefundReferenceRequestDTO payload) {
        requireWechatConfigured();
        return CommandResponseMapper.from(wechat.executeRefund(actor, payload.refundId()));
    }

    @CommandEndpoint("wechat.refundAbnormalResolve")
    @PostMapping("/api/wechat/refund-abnormal-resolve")
    public RefundOrderResponseDTO wechatResolveAbnormalRefund(
            Actor actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @Valid @RequestBody AbnormalRefundResolutionRequestDTO payload) {
        if (wechat == null) {
            throw new BusinessException(PaymentErrorCode.WECHAT_PAY_NOT_CONFIGURED);
        }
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
    public ShipmentResponseDTO supplierApiShipment(
            @RequestHeader(value = "X-Supplier-Id", required = false) String supplierId,
            @RequestHeader(value = "X-Supplier-Key", required = false) String supplierKey,
            @Valid @RequestBody SupplierApiShipRequestDTO payload,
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
            Actor actor, @Valid @RequestBody PickupLookupRequestDTO payload, HttpServletRequest request) {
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
    public TrackingResultResponseDTO shipmentTracking(Actor actor, @PathVariable String shipmentId) {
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
    public WaybillResultResponseDTO issueWaybill(
            Actor actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @Valid @RequestBody WaybillIssueRequestDTO payload) {
        if (logistics == null) {
            throw new BusinessException(FulfillmentErrorCode.WAYBILL_NOT_CONFIGURED);
        }
        return ReadModelMapper.from(logistics.issueWaybill(actor, idempotencyKey, payload));
    }

    private void requireWechatConfigured() {
        if (wechat == null || !wechat.enabled()) {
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
