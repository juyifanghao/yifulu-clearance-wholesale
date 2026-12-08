package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;

/** 事务性可靠事件发件箱表（{@code outbox_event}）只读映射行记录。 */
public record OutboxEventRow(
        String id,
        long version,
        String merchantId,
        String eventType,
        String aggregateType,
        String aggregateId,
        long aggregateVersion,
        String actorId,
        LocalDateTime occurredAt,
        String payloadJson,
        String state,
        int attempts,
        LocalDateTime nextAttemptAt) {}
