package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.SellerType;
import jakarta.validation.constraints.NotBlank;

public record MerchantReviewRequestDTO(
        @NotBlank String merchantId,
        boolean approve,
        String reason,
        String payeeRef,
        SellerType sellerType) {}
