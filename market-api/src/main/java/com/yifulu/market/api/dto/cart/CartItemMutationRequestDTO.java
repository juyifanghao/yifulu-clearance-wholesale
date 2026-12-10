package com.yifulu.market.api.dto.cart;

import jakarta.validation.constraints.NotBlank;

public record CartItemMutationRequestDTO(
        @NotBlank String listingId,
        Integer quantity,
        Integer delta,
        Boolean selected) {
    public CartItemMutationRequestDTO(String listingId, Integer quantity, Integer delta) {
        this(listingId, quantity, delta, null);
    }
}
