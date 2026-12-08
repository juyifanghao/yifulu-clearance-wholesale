package com.yifulu.market.infrastructure.mybatis.trade;

/** 结算预览快照商品行与定价明细子表只读行模型（对应 checkout_quote_line）。 */
public record CheckoutQuoteLineRow(
        String quoteId,
        String lineId,
        String listingId,
        String stockId,
        long contentVersion,
        String title,
        int quantity,
        long unitPriceCents,
        long goodsCents,
        String priceBasis,
        String ruleCode,
        int minOrderQty,
        int purchaseStep,
        int matchedTierThreshold,
        String mixedGroupId,
        boolean waiveSkuMinimum,
        String pricingExplanation,
        String disclosureSnapshot,
        String quotationId,
        String fulfillmentMode,
        String supplierId,
        String supplierSkuCode,
        Long supplierCostCents) {}
