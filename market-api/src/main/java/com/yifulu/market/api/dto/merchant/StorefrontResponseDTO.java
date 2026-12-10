package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record StorefrontResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String shopName,
        String logoRef,
        String intro,
        String servicePhone,
        String pickupAddress,
        Instant updatedAt) implements HttpData {}
