package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;

public record PickupRequestDTO(
        @NotBlank String shipmentId,
        @NotBlank String code) {}
