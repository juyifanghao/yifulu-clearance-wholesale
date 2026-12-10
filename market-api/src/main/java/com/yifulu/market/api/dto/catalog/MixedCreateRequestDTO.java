package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;

public record MixedCreateRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String thresholdType,
        @Positive long minimum,
        boolean waiveSkuMinimum,
        String quantityUnit) {}
