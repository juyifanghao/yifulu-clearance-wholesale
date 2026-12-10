package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record PaymentReferenceRequestDTO(
        @NotBlank String paymentId) {}
