package com.yifulu.market.api.dto.payment;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.List;

public record ReconcileRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String sourceReference,
        @NotNull @Valid List<StatementRowRequestDTO> rows,
        Instant periodStart,
        Instant periodEnd,
        String channel,
        String payeeRef) {
    public ReconcileRequestDTO(String merchantId, String sourceReference, List<StatementRowRequestDTO> rows) {
        this(merchantId, sourceReference, rows, null, null, null, null);
    }
}
