package com.yifulu.market.trigger;

import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import java.util.List;

public final class FulfillmentCommandRegistry {
    private FulfillmentCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(FulfillmentCases fulfillment, WechatShippingSyncCases wechatShipping) {
        return List.of(
                new CommandSpec<>("shipment.create", Commands.Ship.class, fulfillment::ship),
                new CommandSpec<>("shipment.receive", Commands.Receive.class, fulfillment::receive),
                new CommandSpec<>("shipment.pickup", Commands.Pickup.class, fulfillment::pickup),
                new CommandSpec<>("shipment.correctTracking", Commands.CorrectTracking.class,
                        fulfillment::correctTracking),
                new CommandSpec<>("dispatch.ship", Commands.DispatchShip.class, fulfillment::dispatchShip),
                new CommandSpec<>("wechatShipping.retry", Commands.WechatShippingRetry.class, wechatShipping::retry));
    }
}
