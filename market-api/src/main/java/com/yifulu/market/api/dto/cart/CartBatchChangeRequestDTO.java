package com.yifulu.market.api.dto.cart;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import java.util.List;

public record CartBatchChangeRequestDTO(
        @NotEmpty @Valid List<CartItemMutationRequestDTO> items,
        Long expectedVersion) {
    public CartBatchChangeRequestDTO(List<CartItemMutationRequestDTO> items) {
        this(items, null);
    }
}
