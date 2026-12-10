package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record MerchantStatusReasonRequestDTO(
        @NotBlank String merchantId,
        String reason) {}
