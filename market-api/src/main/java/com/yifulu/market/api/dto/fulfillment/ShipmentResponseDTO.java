package com.yifulu.market.api.dto.fulfillment;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.Map;

public record ShipmentResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String orderId,
        String method,
        Map<String, Integer> quantities,
        Map<String, Integer> received,
        String carrier,
        String trackingNo,
        String pickupLocation,
        Instant pickupExpiresAt,
        String state,
        String fulfillmentMode,
        String supplierId,
        String dispatchId,
        String trackingSource,
        String carrierCode,
        String externalShipmentNo,
        Integer trackingCorrectionCount,
        String previousCarrier,
        String previousTrackingNo, Map<String, Integer> inTransitRefunded) implements HttpData {}
