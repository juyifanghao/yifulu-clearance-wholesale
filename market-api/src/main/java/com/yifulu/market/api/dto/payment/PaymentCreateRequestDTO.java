package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record PaymentCreateRequestDTO(
        @NotBlank String orderId,
        @NotBlank String channel) {}
