package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.Set;

public record RoleUpdateRequestDTO(
        @NotBlank String roleId,
        @NotBlank String name,
        @NotEmpty Set<String> permissions,
        boolean enabled) {}
