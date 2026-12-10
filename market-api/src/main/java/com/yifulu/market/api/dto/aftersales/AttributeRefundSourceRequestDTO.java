package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;

public record AttributeRefundSourceRequestDTO(
        @NotBlank String afterSalesId,
        @NotBlank String lineId,
        @NotBlank String source,
        @Positive int quantity,
        String evidenceId,
        String reason) {}
