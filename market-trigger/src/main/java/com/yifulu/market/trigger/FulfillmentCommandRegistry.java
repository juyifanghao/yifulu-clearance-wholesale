package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.FulfillmentCases;
import com.yifulu.market.cases.WechatShippingSyncCases;
import java.util.List;

public final class FulfillmentCommandRegistry {
    private FulfillmentCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(FulfillmentCases fulfillment, WechatShippingSyncCases wechatShipping) {
        return List.of(
                CommandSpec.of(CommandId.SHIPMENT_CREATE, ScalarRequests.Ship.class, "Ship", fulfillment::ship,
                        "merchant.order.ship", CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.SHIPMENT_RECEIVE, ScalarRequests.Receive.class, "Receive",
                        fulfillment::receive,
                        "authenticated; own resource", CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.SHIPMENT_ATTRIBUTE_HISTORICAL_REFUND,
                        ScalarRequests.AttributeHistoricalRefund.class,
                        "AttributeHistoricalRefund", fulfillment::attributeHistoricalRefund,
                        "platform.aftersales.decide",
                        CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.SHIPMENT_PICKUP, ScalarRequests.Pickup.class, "Pickup", fulfillment::pickup,
                        "merchant.pickup.verify; shipment merchant and valid pickup code",
                        CommandResponses.Shipment.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.SHIPMENT_EXTEND_PICKUP, ScalarRequests.ExtendPickup.class, "ExtendPickup",
                        fulfillment::extendPickup, "merchant.order.ship", CommandResponses.Shipment.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.SHIPMENT_CORRECT_TRACKING, ScalarRequests.CorrectTracking.class,
                        "CorrectTracking",
                        fulfillment::correctTracking,
                        "merchant.order.ship or active member of assigned supplier", CommandResponses.Shipment.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.DISPATCH_SHIP, ScalarRequests.DispatchShip.class, "DispatchShip",
                        fulfillment::dispatchShip,
                        "active member of assigned supplier", CommandResponses.Shipment.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.WECHAT_SHIPPING_RETRY, ScalarRequests.WechatShippingRetry.class,
                        "WechatShippingRetry",
                        wechatShipping::retry,
                        "platform.payment.verify", CommandResponses.WechatShippingSync.class,
                        CommandResponseMapper::from));
    }
}
