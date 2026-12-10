package com.yifulu.market.api.dto.inventory;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;

public record StockAdjustRequestDTO(
        @NotBlank String stockId,
        @PositiveOrZero long expectedVersion,
        int delta,
        String reason) {}
