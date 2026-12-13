package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.Map;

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
        Instant updatedAt,
        StorefrontFreightConfigResponseDTO freightConfig) implements HttpData {
    public StorefrontResponseDTO(
            String id,
            long version,
            String ownerId,
            String merchantId,
            String shopName,
            String logoRef,
            String intro,
            String servicePhone,
            String pickupAddress,
            Instant updatedAt) {
        this(id, version, ownerId, merchantId, shopName, logoRef, intro, servicePhone, pickupAddress, updatedAt,
                new StorefrontFreightConfigResponseDTO(null, Map.of()));
    }
}
