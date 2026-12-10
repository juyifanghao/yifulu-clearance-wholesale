package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record SupplierCreateRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String name,
        String contactName,
        String contactPhone,
        String note) {}
