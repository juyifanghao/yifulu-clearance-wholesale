package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;

public record OrderConfirmFreightRequestDTO(
        @NotBlank String orderId,
        boolean accept,
        Long expectedTotalCents) {}
