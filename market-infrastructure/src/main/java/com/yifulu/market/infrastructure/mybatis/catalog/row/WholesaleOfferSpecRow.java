package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 批发规格键值子表行对象（对应 wholesale_offer_spec）。 */
public record WholesaleOfferSpecRow(
        String offerId,
        String specKey,
        String specValue) {}
