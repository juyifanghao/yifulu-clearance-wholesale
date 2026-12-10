package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;

public record SelectionRequestDTO(
        @NotBlank String listingId,
        @Positive int quantity,
        String quotationId) {}
