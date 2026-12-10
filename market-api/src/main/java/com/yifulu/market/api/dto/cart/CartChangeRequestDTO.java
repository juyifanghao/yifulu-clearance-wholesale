package com.yifulu.market.api.dto.cart;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;

public record CartChangeRequestDTO(
        @NotBlank String listingId,
        @PositiveOrZero int quantity,
        long expectedVersion,
        Boolean selected) {
    public CartChangeRequestDTO(String listingId, int quantity, long expectedVersion) {
        this(listingId, quantity, expectedVersion, null);
    }
}
