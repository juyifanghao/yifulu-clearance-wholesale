package com.yifulu.market.api.dto.payment;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;
import java.time.Instant;

public record BankVerifyRequestDTO(
        @NotBlank String voucherId,
        boolean approve,
        String bankReference,
        @PositiveOrZero long amountCents,
        String payeeRef,
        Instant receivedAt,
        String note) {
    public BankVerifyRequestDTO(String voucherId, boolean approve, String bankReference, long amountCents,
            String payeeRef, Instant receivedAt) {
        this(voucherId, approve, bankReference, amountCents, payeeRef, receivedAt, null);
    }
}
