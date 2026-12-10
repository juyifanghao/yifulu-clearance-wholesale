package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;

public record ListingSuspendRequestDTO(
        @NotBlank String listingId,
        String reason) {}
