package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.util.Set;

public record SupplierMembersSetRequestDTO(
        @NotBlank String supplierId,
        @NotNull Set<String> memberUserIds) {}
