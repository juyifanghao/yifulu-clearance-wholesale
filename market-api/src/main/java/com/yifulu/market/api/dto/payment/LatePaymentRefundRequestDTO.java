package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record LatePaymentRefundRequestDTO(
        @NotBlank String orderId,
        String reason) {}
