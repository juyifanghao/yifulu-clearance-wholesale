package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.time.Instant;

/** 本地异步通知收件箱条目，由 Outbox 投递生成。 */
@AggregateCode("InboxEntry")
public record InboxEntry(
        String id,
        long version,
        String ownerId,
        String merchantId,
        String eventType,
        String targetId,
        Instant occurredAt) implements Aggregate {}
