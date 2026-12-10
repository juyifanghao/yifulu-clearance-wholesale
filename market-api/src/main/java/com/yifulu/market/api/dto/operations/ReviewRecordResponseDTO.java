package com.yifulu.market.api.dto.operations;

import com.yifulu.market.api.dto.common.HttpData;
import java.time.Instant;

public record ReviewRecordResponseDTO(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String targetType,
        String targetId,
        long targetVersion,
        String decision,
        String reason,
        String snapshotJson,
        Instant reviewedAt) implements HttpData {}
