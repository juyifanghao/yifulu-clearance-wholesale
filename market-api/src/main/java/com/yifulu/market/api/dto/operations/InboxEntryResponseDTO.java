package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record InboxEntryResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String eventType,
        String targetId,
        Instant occurredAt) implements HttpData {}
