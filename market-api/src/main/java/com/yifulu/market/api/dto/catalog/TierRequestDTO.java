package com.yifulu.market.api.dto.catalog;

import jakarta.validation.constraints.Positive;

public record TierRequestDTO(
        @Positive(message = "INVALID_QUANTITY") int threshold,
        @Positive(message = "PRICE_MUST_BE_POSITIVE") long unitPriceCents) {}
