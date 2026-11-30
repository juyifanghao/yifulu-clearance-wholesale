package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import java.util.List;

public final class FulfillmentCommandRegistry {
    private FulfillmentCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(FulfillmentCases fulfillment, WechatShippingSyncCases wechatShipping) {
        return List.of(
                CommandSpec.of("shipment.create", ScalarRequests.Ship.class, "Ship", fulfillment::ship,
                        "merchant.order.ship", CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of("shipment.receive", ScalarRequests.Receive.class, "Receive", fulfillment::receive,
                        "authenticated; own resource", CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of("shipment.attributeHistoricalRefund", ScalarRequests.AttributeHistoricalRefund.class,
                        "AttributeHistoricalRefund", fulfillment::attributeHistoricalRefund,
                        "platform.aftersales.decide",
                        CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of("shipment.pickup", ScalarRequests.Pickup.class, "Pickup", fulfillment::pickup,
                        "merchant.pickup.verify; shipment merchant and valid pickup code",
                        CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of("shipment.extendPickup", ScalarRequests.ExtendPickup.class, "ExtendPickup",
                        fulfillment::extendPickup, "merchant.order.ship", CommandResponses.Shipment.class,
                        CommandResponseMapper::from),
                CommandSpec.of("shipment.correctTracking", ScalarRequests.CorrectTracking.class, "CorrectTracking",
                        fulfillment::correctTracking,
                        "merchant.order.ship or active member of assigned supplier", CommandResponses.Shipment.class,
                        CommandResponseMapper::from),
                CommandSpec.of("dispatch.ship", ScalarRequests.DispatchShip.class, "DispatchShip",
                        fulfillment::dispatchShip,
                        "active member of assigned supplier", CommandResponses.Shipment.class,
                        CommandResponseMapper::from),
                CommandSpec.of("wechatShipping.retry", ScalarRequests.WechatShippingRetry.class, "WechatShippingRetry",
                        wechatShipping::retry,
                        "platform.payment.verify", CommandResponses.WechatShippingSync.class,
                        CommandResponseMapper::from));
    }
}
