package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record SupplierUpdateRequestDTO(
        @NotBlank String supplierId,
        @NotBlank String name,
        String contactName,
        String contactPhone,
        String note) {}
