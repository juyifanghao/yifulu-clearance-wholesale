package com.yifulu.market.api.dto.catalog;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import java.util.List;

public record RepriceRequestDTO(
        @NotBlank String offerId,
        @PositiveOrZero long expectedVersion,
        @Positive int minOrderQty,
        @Positive int purchaseStep,
        @NotEmpty @Valid List<TierRequestDTO> tiers) {}
