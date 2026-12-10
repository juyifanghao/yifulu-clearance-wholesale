package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;

public record CorrectTrackingRequestDTO(
        @NotBlank String shipmentId,
        @NotBlank String carrier,
        String carrierCode,
        @NotBlank String trackingNo,
        String reason) {}
