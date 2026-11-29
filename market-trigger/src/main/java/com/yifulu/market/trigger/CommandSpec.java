package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.domain.shared.Actor;
import java.util.function.Function;

/** The case enforces access. The response projection runs after execution or receipt replay. */
public final class CommandSpec<C> {
    @FunctionalInterface
    interface Handler<C, R> {
        R apply(Actor actor, String key, C payload);
    }

    private final String name;
    private final Class<C> type;
    private final String access;
    private final Class<? extends HttpData> responseType;
    private final Handler<C, ? extends HttpData> handler;

    private CommandSpec(String name, Class<C> type, String access, Class<? extends HttpData> responseType,
            Handler<C, ? extends HttpData> handler) {
        this.name = name;
        this.type = type;
        this.access = access;
        this.responseType = responseType;
        this.handler = handler;
    }

    static <C, R, D extends HttpData> CommandSpec<C> of(String name, Class<C> type, Handler<C, R> handler,
            String access, Class<D> responseType, Function<R, D> projection) {
        return new CommandSpec<>(name, type, access, responseType,
                (actor, key, payload) -> projection.apply(handler.apply(actor, key, payload)));
    }

    public String name() {
        return name;
    }

    public Class<C> type() {
        return type;
    }

    public String access() {
        return access;
    }

    public Class<? extends HttpData> responseType() {
        return responseType;
    }

    public HttpData invoke(Actor actor, String key, Object payload) {
        return handler.apply(actor, key, type.cast(payload));
    }
}
