package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;

public record TierResponseDTO(
        int threshold,
        long unitPriceCents) implements HttpData {}
