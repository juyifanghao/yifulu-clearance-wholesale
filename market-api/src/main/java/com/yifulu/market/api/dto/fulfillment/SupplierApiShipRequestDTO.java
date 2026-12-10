package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.Map;

public record SupplierApiShipRequestDTO(
        @NotBlank String dispatchId,
        @NotBlank String externalShipmentNo,
        @NotEmpty(message = "EMPTY_SHIPMENT") Map<String, Integer> quantities,
        @NotBlank String carrier,
        String carrierCode,
        @NotBlank String trackingNo) {}
