package com.yifulu.market.api.dto.merchant;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.util.Set;

/** 维护商家店铺级税票政策写命令请求（{@code POST /api/commands/merchant.taxPolicy}）。 */
public record MerchantTaxPolicySaveRequestDTO(
        @NotBlank String merchantId,
        @NotNull Set<String> supportedInvoiceTypes,
        boolean priceTaxInclusive,
        boolean freightInvoicable,
        int issueLeadDays) {}
