package com.yifulu.market.trigger;

import com.yifulu.market.domain.shared.model.valobj.Actor;

/** 单条写命令的 HTTP 名称、载荷类型和执行器。 */
public record CommandSpec<C>(String name, Class<C> type, Handler<C> handler) {
    @FunctionalInterface
    public interface Handler<C> {
        Object apply(Actor actor, String idempotencyKey, C command);
    }

    public Object invoke(Actor actor, String idempotencyKey, Object command) {
        return handler.apply(actor, idempotencyKey, type.cast(command));
    }
}
