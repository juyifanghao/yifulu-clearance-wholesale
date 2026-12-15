package com.yifulu.market.api.dto.merchant;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record PickupPointResponseDTO(
        String id,
        long version,
        String merchantId,
        String name,
        String address,
        String contactPhone,
        String businessHours,
        boolean enabled,
        Instant updatedAt,
        boolean supportsHeavyClearance) implements HttpData {
    public PickupPointResponseDTO(
            String id,
            long version,
            String merchantId,
            String name,
            String address,
            String contactPhone,
            String businessHours,
            boolean enabled,
            Instant updatedAt) {
        this(id, version, merchantId, name, address, contactPhone, businessHours, enabled, updatedAt, true);
    }
}
