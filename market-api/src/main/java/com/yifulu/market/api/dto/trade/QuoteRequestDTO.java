package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;

public record QuoteRequestDTO(
        @NotBlank String lotId,
        @Positive int quantity,
        String message) {}
