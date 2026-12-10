package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;

public record ReturnGoodsRequestDTO(
        @NotBlank String afterSalesId,
        @NotBlank String carrier,
        @NotBlank String trackingNo) {}
