package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.time.Instant;

public record AbnormalRefundResolutionRequestDTO(
        @NotBlank String refundId,
        @NotBlank String offlineReference,
        @Positive long amountCents,
        Instant refundedAt) {}
