package com.yifulu.market.infrastructure.mybatis.row;

/** 商家自提点分页查询行对象。 */
public record PickupPointRow(
        String id,
        long version,
        String merchantId,
        String name,
        String addressEnc,
        String contactPhoneEnc,
        String businessHours,
        boolean enabled) {}
