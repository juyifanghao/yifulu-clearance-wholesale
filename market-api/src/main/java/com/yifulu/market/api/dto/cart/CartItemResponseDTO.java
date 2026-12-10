package com.yifulu.market.api.dto.cart;

import com.yifulu.market.api.dto.common.HttpData;

public record CartItemResponseDTO(
        String listingId,
        String merchantId,
        int quantity,
        long seenVersion,
        Boolean selected) implements HttpData {}
