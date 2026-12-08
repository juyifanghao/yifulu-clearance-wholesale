package com.yifulu.market.infrastructure.mybatis.catalog.row;

/** 批发公开图片子表行对象（对应 wholesale_offer_image）。 */
public record WholesaleOfferImageRow(
        String offerId,
        int seqNo,
        String imageRef) {}
