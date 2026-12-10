package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.time.Instant;
import java.util.Map;

public record ShipRequestDTO(
        @NotBlank String orderId,
        @NotEmpty(message = "EMPTY_SHIPMENT") Map<String, Integer> quantities,
        String carrier,
        String trackingNo,
        String pickupLocation,
        Instant pickupExpiresAt,
        String carrierCode) {
    public ShipRequestDTO(String orderId, Map<String, Integer> quantities, String carrier, String trackingNo,
            String pickupLocation, Instant pickupExpiresAt) {
        this(orderId, quantities, carrier, trackingNo, pickupLocation, pickupExpiresAt, null);
    }
}
