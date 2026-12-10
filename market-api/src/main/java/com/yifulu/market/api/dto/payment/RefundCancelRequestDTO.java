package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record RefundCancelRequestDTO(
        @NotBlank String refundId,
        String reason) {}
