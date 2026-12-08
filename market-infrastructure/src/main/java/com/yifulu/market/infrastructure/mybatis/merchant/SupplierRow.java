package com.yifulu.market.infrastructure.mybatis.merchant;

/** 代发供应商主表（{@code supplier}）持久化行对象。 */
public record SupplierRow(
        String id,
        long version,
        String merchantId,
        String name,
        String contactNameEnc,
        String contactPhoneEnc,
        String state,
        String apiKeyHashEnc,
        String apiKeyHashBidx,
        String apiKeyPrefix,
        String noteEnc) {}
