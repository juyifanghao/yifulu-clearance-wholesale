package com.yifulu.market.infrastructure.mybatis.merchant;

/** 商家主表（{@code merchant}）持久化只读/映射行对象。 */
public record MerchantRow(
        String id,
        long version,
        String ownerId,
        String legalNameEnc,
        String qualificationRefEnc,
        String state,
        String reason,
        String payeeRefEnc,
        String payeeRefBidx,
        String sellerType) {}
