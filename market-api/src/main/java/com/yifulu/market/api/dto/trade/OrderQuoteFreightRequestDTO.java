package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;

public record OrderQuoteFreightRequestDTO(
        @NotBlank String orderId,
        @PositiveOrZero long freightCents,
        String handlingTerms,
        String note) {}
