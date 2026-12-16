package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;

public record BindCredentialsRequestDTO(
        @NotBlank String login,
        @NotBlank String password) {}
