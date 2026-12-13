package com.yifulu.market.api.dto.merchant;

public record FreightPolicyResponseDTO(
        String mode,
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
