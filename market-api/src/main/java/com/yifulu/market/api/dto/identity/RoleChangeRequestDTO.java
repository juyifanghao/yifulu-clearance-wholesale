package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.util.Set;

public record RoleChangeRequestDTO(
        @NotBlank String userId,
        @NotNull Set<String> roles) {}
