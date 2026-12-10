package com.yifulu.market.api.dto.inventory;

import com.yifulu.market.api.dto.common.HttpData;

public record InventoryItemResponseDTO(
        String id,
        long version,
        String merchantId,
        int onHand,
        int reserved,
        int sold,
        boolean replenishable,
        int refundRestockQuota) implements HttpData {}
