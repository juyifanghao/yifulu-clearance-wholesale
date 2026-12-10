package com.yifulu.market.api.dto.aftersales;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record TimelineEntryResponseDTO(
        Instant occurredAt,
        String actorId,
        String actorRole,
        String action,
        String targetState,
        String note) implements HttpData {}
