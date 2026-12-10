package com.yifulu.market.api.dto.identity;

import jakarta.validation.constraints.NotBlank;

public record AccountDeleteRequestDTO(
        @NotBlank String confirmation) {}
