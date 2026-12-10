package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record SupplierIdRequestDTO(
        @NotBlank String supplierId) {}
