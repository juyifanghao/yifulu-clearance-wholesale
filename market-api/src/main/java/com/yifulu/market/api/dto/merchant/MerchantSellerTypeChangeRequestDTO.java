package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.SellerType;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

public record MerchantSellerTypeChangeRequestDTO(
        @NotBlank String merchantId,
        @NotNull SellerType sellerType,
        String reason) {}
