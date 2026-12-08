package com.yifulu.market.infrastructure.mybatis.merchant;

import java.time.LocalDateTime;

/** 卖家自提网点表（{@code pickup_point}）完整持久化行对象。 */
public record PickupPointEntityRow(
        String id,
        long version,
        String merchantId,
        String name,
        String addressEnc,
        String contactPhoneEnc,
        String businessHours,
        boolean enabled,
        LocalDateTime updatedAt) {}
