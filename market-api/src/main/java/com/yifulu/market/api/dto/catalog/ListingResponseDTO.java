package com.yifulu.market.api.dto.catalog;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record ListingResponseDTO(
        String id,
        long version,
        String merchantId,
        String scene,
        String targetId,
        long contentVersion,
        String state,
        String reviewReason,
        Instant publishedAt,
        String stockId) implements HttpData {}
