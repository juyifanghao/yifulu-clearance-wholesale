package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;

public record AssetLineRequestDTO(
        @NotBlank String assetRef,
        @NotBlank String name,
        @Positive(message = "INVALID_QUANTITY") int quantity,
        @NotBlank String unit,
        @Positive(message = "PRICE_MUST_BE_POSITIVE") Long allocatedPriceCents) {
    public AssetLineRequestDTO(String assetRef, String name, int quantity, String unit) {
        this(assetRef, name, quantity, unit, null);
    }
}
