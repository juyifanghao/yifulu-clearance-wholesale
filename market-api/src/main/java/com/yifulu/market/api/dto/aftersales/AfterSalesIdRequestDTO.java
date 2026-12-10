package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;

public record AfterSalesIdRequestDTO(
        @NotBlank String afterSalesId) {}
