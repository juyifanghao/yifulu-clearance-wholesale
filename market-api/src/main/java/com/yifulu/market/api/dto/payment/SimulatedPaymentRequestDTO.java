package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record SimulatedPaymentRequestDTO(
        @NotBlank String paymentId,
        @NotBlank String outcome) {}
