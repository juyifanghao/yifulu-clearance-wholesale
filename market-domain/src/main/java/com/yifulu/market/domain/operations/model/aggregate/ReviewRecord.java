package com.yifulu.market.domain.operations.model.aggregate;

import java.time.Instant;

/** 不可变审核快照记录（纯追加基础设施归档）：后续主体资料或商品修订不会覆盖已发生审核时的目标快照与理由。 */
public record ReviewRecord(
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
        Instant reviewedAt) {
    public String state() {
        return decision;
    }
}
