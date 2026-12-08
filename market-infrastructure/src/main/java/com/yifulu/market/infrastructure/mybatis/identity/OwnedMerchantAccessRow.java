package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code /api/me} 店主名下直属商家与修订号查询行对象。 */
public record OwnedMerchantAccessRow(
        String merchantId,
        String legalNameEnc,
        String merchantState,
        String sellerType,
        long merchantRevision) {}
