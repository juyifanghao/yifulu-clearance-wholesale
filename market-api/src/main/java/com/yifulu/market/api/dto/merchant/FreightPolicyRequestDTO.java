package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record FreightPolicyRequestDTO(
        @NotBlank String mode,
        Long fixedFeeCents,
        Integer firstUnits,
        Long firstFeeCents,
        Integer nextUnits,
        Long nextFeeCents,
        Integer unitGrossWeightGrams,
        Integer firstWeightGrams,
        Integer stepWeightGrams,
        Long stepFeeCents,
        Long estimatedMinCents,
        Long estimatedMaxCents,
        String logisticsNote,
        String handlingTerms) {}
