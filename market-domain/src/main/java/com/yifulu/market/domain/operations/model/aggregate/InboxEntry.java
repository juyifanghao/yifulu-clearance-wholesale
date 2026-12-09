package com.yifulu.market.domain.operations.model.aggregate;

import java.time.Instant;

/** 本地异步通知收件箱条目（纯基础设施记录），由 Outbox 幂等投递生成。 */
public record InboxEntry(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String eventType,
        String targetId,
        Instant occurredAt) {}
