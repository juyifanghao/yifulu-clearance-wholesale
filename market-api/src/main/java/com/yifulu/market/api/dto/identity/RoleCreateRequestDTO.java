package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.Set;

public record RoleCreateRequestDTO(
        @NotBlank String scopeType,
        String scopeId,
        @NotBlank String code,
        @NotBlank String name,
        @NotEmpty Set<String> permissions) {}
