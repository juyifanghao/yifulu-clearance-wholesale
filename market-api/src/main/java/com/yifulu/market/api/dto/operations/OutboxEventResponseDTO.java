package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;
import java.util.Map;

public record OutboxEventResponseDTO(
        String id,
        long version,
        String merchantId,
        String eventType,
        String aggregateType,
        String aggregateId,
        long aggregateVersion,
        String actorId,
        Instant occurredAt,
        Map<String, String> payload,
        String state,
        int attempts,
        Instant nextAttemptAt) implements HttpData {}
