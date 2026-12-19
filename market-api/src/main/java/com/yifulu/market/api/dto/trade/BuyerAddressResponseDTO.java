package com.yifulu.market.api.dto.trade;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

/** 买家云端收货地址响应 DTO（手机号已解密返回，仅归属买家可见）。 */
public record BuyerAddressResponseDTO(
        String id,
        long version,
        String receiver,
        String phone,
        String address,
        boolean isDefault,
        Instant createdAt,
        Instant updatedAt) implements HttpData {}
