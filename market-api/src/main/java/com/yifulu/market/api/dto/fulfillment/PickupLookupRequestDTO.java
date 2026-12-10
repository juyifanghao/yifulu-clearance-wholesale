package com.yifulu.market.api.dto.fulfillment;

import jakarta.validation.constraints.NotBlank;

public record PickupLookupRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String code) {}
