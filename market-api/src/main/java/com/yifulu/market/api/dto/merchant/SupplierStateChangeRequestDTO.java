package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record SupplierStateChangeRequestDTO(
        @NotBlank String supplierId,
        @NotBlank String state,
        String reason) {}
