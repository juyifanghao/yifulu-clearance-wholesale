package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;

public record RoleBindingChangeRequestDTO(
        @NotBlank String userId,
        @NotBlank String roleId,
        @NotBlank String scopeType,
        String scopeId,
        boolean enabled) {}
