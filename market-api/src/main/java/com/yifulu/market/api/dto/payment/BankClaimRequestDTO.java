package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.time.Instant;

public record BankClaimRequestDTO(
        @NotBlank String orderId,
        @NotBlank String bankReference,
        @Positive long amountCents,
        @NotBlank String payeeRef,
        Instant receivedAt,
        String note) {
    public BankClaimRequestDTO(String orderId, String bankReference, long amountCents, String payeeRef,
            Instant receivedAt) {
        this(orderId, bankReference, amountCents, payeeRef, receivedAt, null);
    }
}
