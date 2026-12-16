package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;

public record AdminResetPasswordRequestDTO(
        @NotBlank String userId,
        @NotBlank String newPassword,
        @NotBlank String reason) {}
