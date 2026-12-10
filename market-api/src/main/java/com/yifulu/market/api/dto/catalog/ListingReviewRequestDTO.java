package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;

public record ListingReviewRequestDTO(
        @NotBlank String listingId,
        @PositiveOrZero long expectedContentVersion,
        boolean approve,
        String reason) {}
