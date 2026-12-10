package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;

/** 不可变审核快照表（{@code review_record}）只读映射行记录。 */
public record ReviewRecordRow(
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
        LocalDateTime reviewedAt) {}
