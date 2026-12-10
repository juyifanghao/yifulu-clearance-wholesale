package com.yifulu.market.api.dto.aftersales;

import jakarta.validation.constraints.NotBlank;

public record ReturnInspectRequestDTO(
        @NotBlank String afterSalesId,
        Boolean approved,
        String note) {
    public ReturnInspectRequestDTO(String afterSalesId, String note) {
        this(afterSalesId, Boolean.TRUE, note);
    }
}
