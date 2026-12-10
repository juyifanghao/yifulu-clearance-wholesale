package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.fulfillment.AttributeHistoricalRefundRequestDTO;
import com.yifulu.market.api.dto.fulfillment.CorrectTrackingRequestDTO;
import com.yifulu.market.api.dto.fulfillment.DispatchShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ExtendPickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipmentResponseDTO;
import com.yifulu.market.api.dto.fulfillment.WechatShippingRetryRequestDTO;
import com.yifulu.market.api.dto.fulfillment.WechatShippingSyncResponseDTO;
import jakarta.validation.Valid;
import com.yifulu.market.cases.fulfillment.FulfillmentCases;
import com.yifulu.market.cases.fulfillment.WechatShippingSyncCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.CommandResponseMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 发货、签收、自提核销（含防爆破限流钩子）、延期自提、纠偏单号、供应商代发与微信发货重试命令控制器（8 条显式端点）。 */
@RestController
@RequestMapping("/api/commands")
public class FulfillmentCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final FulfillmentCases fulfillment;
    private final WechatShippingSyncCases wechatShipping;
    private final ApiRateLimiters rateLimiters;

    public FulfillmentCommandController(
            FulfillmentCases fulfillment,
            WechatShippingSyncCases wechatShipping,
            ApiRateLimiters rateLimiters) {
        this.fulfillment = Objects.requireNonNull(fulfillment, "fulfillment");
        this.wechatShipping = Objects.requireNonNull(wechatShipping, "wechatShipping");
        this.rateLimiters = Objects.requireNonNull(rateLimiters, "rateLimiters");
    }

    @CommandEndpoint("shipment.create")
    @PostMapping("/shipment.create")
    public ShipmentResponseDTO createShipment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ShipRequestDTO request) {
        return CommandResponseMapper.from(fulfillment.ship(actor, idempotencyKey, request));
    }

    @CommandEndpoint("shipment.receive")
    @PostMapping("/shipment.receive")
    public ShipmentResponseDTO receiveShipment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ReceiveRequestDTO request) {
        return CommandResponseMapper.from(fulfillment.receive(actor, idempotencyKey, request));
    }

    @CommandEndpoint("shipment.attributeHistoricalRefund")
    @PostMapping("/shipment.attributeHistoricalRefund")
    public ShipmentResponseDTO attributeHistoricalRefund(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody AttributeHistoricalRefundRequestDTO request) {
        return CommandResponseMapper.from(fulfillment.attributeHistoricalRefund(actor, idempotencyKey, request));
    }

    @CommandEndpoint("shipment.pickup")
    @PostMapping("/shipment.pickup")
    public ShipmentResponseDTO verifyPickup(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody PickupRequestDTO request,
            HttpServletRequest servletRequest) {
        String merchantId = fulfillment.verifyPickupAccessForShipment(actor, request.shipmentId());
        var shipment = rateLimiters.executePickupProtected(
                actor.userId(),
                RequestContext.resolveClientIp(servletRequest),
                merchantId,
                () -> fulfillment.pickup(actor, idempotencyKey, request));
        return CommandResponseMapper.from(shipment);
    }

    @CommandEndpoint("shipment.extendPickup")
    @PostMapping("/shipment.extendPickup")
    public ShipmentResponseDTO extendPickup(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ExtendPickupRequestDTO request) {
        return CommandResponseMapper.from(fulfillment.extendPickup(actor, idempotencyKey, request));
    }

    @CommandEndpoint("shipment.correctTracking")
    @PostMapping("/shipment.correctTracking")
    public ShipmentResponseDTO correctTracking(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody CorrectTrackingRequestDTO request) {
        return CommandResponseMapper.from(fulfillment.correctTracking(actor, idempotencyKey, request));
    }

    @CommandEndpoint("dispatch.ship")
    @PostMapping("/dispatch.ship")
    public ShipmentResponseDTO dispatchShip(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody DispatchShipRequestDTO request) {
        return CommandResponseMapper.from(fulfillment.dispatchShip(actor, idempotencyKey, request));
    }

    @CommandEndpoint("wechatShipping.retry")
    @PostMapping("/wechatShipping.retry")
    public WechatShippingSyncResponseDTO retryWechatShipping(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody WechatShippingRetryRequestDTO request) {
        return CommandResponseMapper.from(wechatShipping.retry(actor, idempotencyKey, request));
    }
}
