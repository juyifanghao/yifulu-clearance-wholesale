package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;

public record TestPaymentRequestDTO(
        @NotBlank String paymentId,
        @Positive long amountCents,
        String payeeRef,
        String providerTradeNo) {}
