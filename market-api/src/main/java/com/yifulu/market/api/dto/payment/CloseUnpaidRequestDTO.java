package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;

public record CloseUnpaidRequestDTO(
        @NotBlank String orderId,
        String paymentId,
        String bankCheckReference) {}
