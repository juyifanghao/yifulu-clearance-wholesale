package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;

public record AfterSalesDisputeRequestDTO(
        @NotBlank String afterSalesId,
        String reason) {}
