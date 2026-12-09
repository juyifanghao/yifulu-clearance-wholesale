package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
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
    public CommandResponses.Shipment createShipment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.Ship request) {
        return CommandResponseMapper.from(fulfillment.ship(actor, idempotencyKey, request));
    }

    @CommandEndpoint("shipment.receive")
    @PostMapping("/shipment.receive")
    public CommandResponses.Shipment receiveShipment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.Receive request) {
        return CommandResponseMapper.from(fulfillment.receive(actor, idempotencyKey, request));
    }

    @CommandEndpoint("shipment.attributeHistoricalRefund")
    @PostMapping("/shipment.attributeHistoricalRefund")
    public CommandResponses.Shipment attributeHistoricalRefund(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.AttributeHistoricalRefund request) {
        return CommandResponseMapper.from(fulfillment.attributeHistoricalRefund(actor, idempotencyKey, request));
    }

    @CommandEndpoint("shipment.pickup")
    @PostMapping("/shipment.pickup")
    public CommandResponses.Shipment verifyPickup(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.Pickup request,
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
    public CommandResponses.Shipment extendPickup(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.ExtendPickup request) {
        return CommandResponseMapper.from(fulfillment.extendPickup(actor, idempotencyKey, request));
    }

    @CommandEndpoint("shipment.correctTracking")
    @PostMapping("/shipment.correctTracking")
    public CommandResponses.Shipment correctTracking(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.CorrectTracking request) {
        return CommandResponseMapper.from(fulfillment.correctTracking(actor, idempotencyKey, request));
    }

    @CommandEndpoint("dispatch.ship")
    @PostMapping("/dispatch.ship")
    public CommandResponses.Shipment dispatchShip(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.DispatchShip request) {
        return CommandResponseMapper.from(fulfillment.dispatchShip(actor, idempotencyKey, request));
    }

    @CommandEndpoint("wechatShipping.retry")
    @PostMapping("/wechatShipping.retry")
    public CommandResponses.WechatShippingSync retryWechatShipping(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.WechatShippingRetry request) {
        return CommandResponseMapper.from(wechatShipping.retry(actor, idempotencyKey, request));
    }
}
