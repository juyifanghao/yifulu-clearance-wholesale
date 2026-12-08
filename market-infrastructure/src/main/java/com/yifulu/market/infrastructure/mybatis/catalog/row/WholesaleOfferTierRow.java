package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 批发阶梯价子表行对象（对应 wholesale_offer_tier）。 */
public record WholesaleOfferTierRow(
        String offerId,
        int threshold,
        long unitPriceCents) {}
