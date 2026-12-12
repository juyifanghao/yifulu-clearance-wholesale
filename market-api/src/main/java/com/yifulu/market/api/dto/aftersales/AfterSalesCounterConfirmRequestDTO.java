package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;

/** 买家确认或拒绝商家协商赔偿方案的命令入参。 */
public record AfterSalesCounterConfirmRequestDTO(
        @NotBlank String caseId,
        boolean accept,
        String note) {}
