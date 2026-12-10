package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import java.util.Set;

public record MerchantApplyRequestDTO(
        @NotBlank String legalName,
        @NotBlank String qualificationRef,
        @NotEmpty Set<String> categories) {}
