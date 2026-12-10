package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record EvidenceResponseDTO(
        String id,
        long version,
        String ownerId,
        String mediaType,
        String sha256,
        long sizeBytes,
        String purpose,
        Instant createdAt,
        String publicUrl) implements HttpData {}
