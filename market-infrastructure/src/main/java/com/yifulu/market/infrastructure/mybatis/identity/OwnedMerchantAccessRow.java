package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code /api/me} 店主名下直属商家查询行对象。 */
public record OwnedMerchantAccessRow(
        String merchantId,
        String legalName,
        String merchantState,
        String sellerType) {}
