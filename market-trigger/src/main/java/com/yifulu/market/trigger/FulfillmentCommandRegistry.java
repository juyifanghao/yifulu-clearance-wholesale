package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import java.util.List;

public final class FulfillmentCommandRegistry {
    private FulfillmentCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(FulfillmentCases fulfillment, WechatShippingSyncCases wechatShipping) {
        return List.of(
                CommandSpec.of("shipment.create", Commands.Ship.class, fulfillment::ship,
                        "merchant.order.ship", CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of("shipment.receive", Commands.Receive.class, fulfillment::receive,
                        "authenticated; own resource", CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of("shipment.pickup", Commands.Pickup.class, fulfillment::pickup,
                        "merchant.pickup.verify; shipment merchant and valid pickup code",
                        CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of("shipment.correctTracking", Commands.CorrectTracking.class, fulfillment::correctTracking,
                        "merchant.order.ship or active member of assigned supplier", CommandResponses.Shipment.class,
                        CommandResponseMapper::from),
                CommandSpec.of("dispatch.ship", Commands.DispatchShip.class, fulfillment::dispatchShip,
                        "active member of assigned supplier", CommandResponses.Shipment.class,
                        CommandResponseMapper::from),
                CommandSpec.of("wechatShipping.retry", Commands.WechatShippingRetry.class, wechatShipping::retry,
                        "platform.payment.verify", CommandResponses.WechatShippingSync.class,
                        CommandResponseMapper::from));
    }
}
