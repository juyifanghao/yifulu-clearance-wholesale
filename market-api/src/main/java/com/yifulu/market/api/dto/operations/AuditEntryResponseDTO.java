package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record AuditEntryResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String command,
        String targetType,
        String targetId,
        String requestKey,
        Instant occurredAt) implements HttpData {}
