package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.HttpData;
import java.util.Set;

/** 商家店铺级税票政策与开票承诺 DTO。 */
public record MerchantTaxPolicyDTO(
        Set<String> supportedInvoiceTypes,
        boolean priceTaxInclusive,
        boolean freightInvoicable,
        int issueLeadDays) implements HttpData {}
