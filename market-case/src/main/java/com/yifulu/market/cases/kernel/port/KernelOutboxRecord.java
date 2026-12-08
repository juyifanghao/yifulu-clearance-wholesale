package com.yifulu.market.cases.kernel.port;

import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;

/**
 * 面向关系型表 {@code outbox_events} 的事务发件箱记录模型。
 *
 * <p>严禁在 {@code payload} 中写入凭证、手机号、收货地址、银行账号或令牌明文。
 */
public record KernelOutboxRecord(
        String eventId,
        String merchantId,
        OutboxEventType eventType,
        String aggregateType,
        String aggregateId,
        long aggregateVersion,
        String actorId,
        Instant occurredAt,
        Map<String, String> payload,
        OutboxEventState state,
        int attempts,
        Instant nextAttemptAt) {
    public KernelOutboxRecord {
        eventId = Checks.text(eventId, "EVENT_ID", 120);
        merchantId = merchantId == null ? "" : merchantId;
        Objects.requireNonNull(eventType, "eventType");
        aggregateType = Checks.text(aggregateType, "AGGREGATE_TYPE", 120);
        aggregateId = Checks.text(aggregateId, "AGGREGATE_ID", 120);
        actorId = Checks.text(actorId, "USER_ID", 80);
        Objects.requireNonNull(occurredAt, "occurredAt");
        payload = payload == null ? Map.of() : Map.copyOf(payload);
        Objects.requireNonNull(state, "state");
        if (attempts < 0) {
            throw new IllegalArgumentException("事件投递重试次数不可为负");
        }
        Objects.requireNonNull(nextAttemptAt, "nextAttemptAt");
    }
}
