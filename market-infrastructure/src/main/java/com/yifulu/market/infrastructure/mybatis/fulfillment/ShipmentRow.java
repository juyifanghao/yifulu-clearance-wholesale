package com.yifulu.market.infrastructure.mybatis.fulfillment;

import java.time.LocalDateTime;

/** 物流/自提包裹主表（{@code shipment}）持久化映射行对象（P0-4：pickup_code_enc + pickup_code_hash）。 */
public record ShipmentRow(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String method,
        String carrier,
        String trackingNo,
        String pickupLocation,
        LocalDateTime pickupExpiresAt,
        String pickupCodeEnc,
        String pickupCodeHash,
        String state,
        String fulfillmentMode,
        String supplierId,
        String dispatchId,
        String trackingSource,
        String carrierCode,
        String externalShipmentNo,
        int trackingCorrectionCount,
        String previousCarrier,
        String previousTrackingNo,
        LocalDateTime createdAt,
        LocalDateTime updatedAt) {}
