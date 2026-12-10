package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;

public record AssetLineRequestDTO(
        @NotBlank String assetRef,
        @NotBlank String name,
        @Positive(message = "INVALID_QUANTITY") int quantity,
        @NotBlank String unit) {}
