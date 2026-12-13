package com.yifulu.market.infrastructure.mybatis.merchant;

/** 商家主表（{@code merchant}）持久化只读/映射行对象。 */
public record MerchantRow(
        String id,
        long version,
        String ownerId,
        String legalName,
        String qualificationRef,
        String categoriesJson,
        String state,
        String reason,
        String payeeRef,
        String sellerType,
        String supportedInvoiceTypes,
        boolean priceTaxInclusive,
        boolean freightInvoicable,
        int invoiceLeadDays) {}
