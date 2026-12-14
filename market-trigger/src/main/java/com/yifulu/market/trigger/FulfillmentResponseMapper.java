package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.fulfillment.ShipmentResponseDTO;
import com.yifulu.market.api.dto.fulfillment.WechatShippingSyncResponseDTO;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;

/** 发货履约与微信发货同步响应映射。 */
final class FulfillmentResponseMapper {
    private FulfillmentResponseMapper() {
    }

    static ShipmentResponseDTO from(Shipment value) {
        if (value == null)
            return null;
        return new ShipmentResponseDTO(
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

    static WechatShippingSyncResponseDTO from(WechatShippingSync value) {
        if (value == null)
            return null;
        String projectedError;
        if (value.uploadInProgress()) {
            projectedError = "WECHAT_SHIPPING_IN_PROGRESS";
        } else if (value.waitingForFinalReport()) {
            projectedError = "WECHAT_SHIPPING_WAITING_FOR_FINAL";
        } else {
            projectedError = value.lastError();
        }
        return new WechatShippingSyncResponseDTO(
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
                projectedError,
                value.providerTraceId(),
                value.nextAttemptAt(),
                value.syncedAt(),
                value.updatedAt());
    }
}
