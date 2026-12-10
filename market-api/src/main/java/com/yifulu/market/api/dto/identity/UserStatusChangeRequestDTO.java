package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;

public record UserStatusChangeRequestDTO(
        @NotBlank String userId,
        boolean enabled,
        String reason) {}
