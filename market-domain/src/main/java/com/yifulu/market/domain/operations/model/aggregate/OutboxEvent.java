package com.yifulu.market.domain.operations.model.aggregate;

import com.yifulu.market.domain.operations.model.valobj.OutboxEventState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.time.Instant;
import java.util.Map;

/** 事务性可靠事件发件箱记录；不把凭证、地址、令牌原文放入事件载荷。 */
@AggregateCode("OutboxEvent")
public record OutboxEvent(
        String id,
        long version,
        String merchantId,
        String eventType,
        String aggregateType,
        String aggregateId,
        long aggregateVersion,
        String actorId,
        Instant occurredAt,
        Map<String, String> payload,
        String state,
        int attempts,
        Instant nextAttemptAt) implements Aggregate {
    public OutboxEvent {
        payload = Map.copyOf(payload);
        state = OutboxEventState.parse(state).name();
    }

    public OutboxEventState stateEnum() {
        return OutboxEventState.parse(state);
    }

    public boolean isDeliverable() {
        return stateEnum().isDeliverable();
    }

    public OutboxEvent sent() {
        return new OutboxEvent(id, version + 1, merchantId, eventType, aggregateType, aggregateId, aggregateVersion,
                actorId, occurredAt, payload, OutboxEventState.SENT.name(), attempts, nextAttemptAt);
    }

    public OutboxEvent failed(Instant now) {
        OutboxEventState nextState = attempts + 1 >= 8 ? OutboxEventState.DEAD : OutboxEventState.NEW;
        return new OutboxEvent(id, version + 1, merchantId, eventType, aggregateType, aggregateId, aggregateVersion,
                actorId, occurredAt, payload, nextState.name(), attempts + 1,
                now.plusSeconds(Math.min(3600, 1L << Math.min(attempts + 1, 12))));
    }
}
