package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;

/** 发货履约与微信发货同步响应映射。 */
final class FulfillmentResponseMapper {
    private FulfillmentResponseMapper() {
    }

    static CommandResponses.Shipment from(Shipment value) {
        if (value == null)
            return null;
        return new CommandResponses.Shipment(
                value.id(),
                value.version(),
                value.ownerId(),
                value.merchantId(),
                value.orderId(),
                value.method() == null ? null : value.method().name(),
                value.quantities(),
                value.received(),
                value.carrier(),
                value.trackingNo(),
                value.pickupLocation(),
                value.pickupExpiresAt(),
                value.state(),
                value.fulfillmentMode() == null ? null : value.fulfillmentMode().name(),
                value.supplierId(),
                value.dispatchId(),
                value.trackingSource(),
                value.carrierCode(),
                value.externalShipmentNo(),
                value.trackingCorrectionCount(),
                value.previousCarrier(),
                value.previousTrackingNo(),
                value.inTransitRefunded());
    }

    static CommandResponses.WechatShippingSync from(WechatShippingSync value) {
        if (value == null)
            return null;
        return new CommandResponses.WechatShippingSync(
                value.id(),
                value.version(),
                value.buyerUserId(),
                value.merchantId(),
                value.orderId(),
                value.shipmentId(),
                value.paymentId(),
                value.transactionId(),
                value.logisticsType(),
                value.expressCompany(),
                value.trackingNo(),
                value.state(),
                value.attempts(),
                value.waitingForFinalReport() ? "WECHAT_SHIPPING_WAITING_FOR_FINAL" : value.lastError(),
                value.providerTraceId(),
                value.nextAttemptAt(),
                value.syncedAt(),
                value.updatedAt());
    }
}
