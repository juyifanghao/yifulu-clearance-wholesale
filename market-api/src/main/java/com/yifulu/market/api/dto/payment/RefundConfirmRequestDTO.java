package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.time.Instant;

public record RefundConfirmRequestDTO(
        @NotBlank String refundId,
        @NotBlank String externalReference,
        @Positive long amountCents,
        Instant refundedAt) {
    public RefundConfirmRequestDTO(String refundId, String externalReference, long amountCents) {
        this(refundId, externalReference, amountCents, null);
    }
}
