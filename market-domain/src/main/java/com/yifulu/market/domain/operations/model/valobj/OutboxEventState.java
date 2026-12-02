package com.yifulu.market.domain.operations.model.valobj;

import java.util.Optional;

/**
 * 事务性可靠事件发件箱（{@code OutboxEvent}）投递状态值对象。
 * 属于内部可靠性状态机，不作为外部 HTTP 请求入参，不引入额外客户端业务错误码。
 */
public enum OutboxEventState {
    NEW, SENT, DEAD;

    public static Optional<OutboxEventState> tryParse(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String normalized = raw.strip();
        for (OutboxEventState value : values()) {
            if (value.name().equals(normalized)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }

    public static OutboxEventState parse(String raw) {
        return tryParse(raw).orElseThrow(
                () -> new IllegalArgumentException("Invalid outbox event state: " + raw));
    }

    public boolean isNew() {
        return this == NEW;
    }

    public boolean isSent() {
        return this == SENT;
    }

    public boolean isDead() {
        return this == DEAD;
    }

    /** 处于待投递或本地死信补偿重试队列中的状态。 */
    public boolean isDeliverable() {
        return this == NEW || this == DEAD;
    }
}
