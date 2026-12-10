package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.util.Set;

public record MemberChangeRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String userId,
        @NotNull Set<String> roles) {}
