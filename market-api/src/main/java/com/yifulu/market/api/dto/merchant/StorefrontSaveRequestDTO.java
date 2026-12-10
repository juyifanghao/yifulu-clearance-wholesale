package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;

public record StorefrontSaveRequestDTO(
        @NotBlank String merchantId,
        @NotBlank String shopName,
        String logoRef,
        String intro,
        String servicePhone,
        String pickupAddress) {}
