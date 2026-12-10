package com.yifulu.market.api.dto.trade;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import java.time.Instant;

public record QuoteIssueRequestDTO(
        @NotBlank String quotationId,
        @Positive long goodsCents,
        @NotNull Instant expiresAt) {}
