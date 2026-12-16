package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;

public record ChangePasswordRequestDTO(
        @NotBlank String currentPassword,
        @NotBlank String newPassword) {}
