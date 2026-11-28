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
    private final Class<?> publishedType;
    private final String access;
    private final Class<? extends HttpData> responseType;
    private final Handler<C, ? extends HttpData> handler;

    private CommandSpec(String name, Class<C> type, Class<?> publishedType, String access,
            Class<? extends HttpData> responseType,
            Handler<C, ? extends HttpData> handler) {
        this.name = name;
        this.type = type;
        this.publishedType = publishedType;
        this.access = access;
        this.responseType = responseType;
        this.handler = handler;
    }

    static <C, R, D extends HttpData> CommandSpec<C> of(String name, Class<C> type, Handler<C, R> handler,
            String access, Class<D> responseType, Function<R, D> projection) {
        return new CommandSpec<>(name, type, type, access, responseType,
                (actor, key, payload) -> projection.apply(handler.apply(actor, key, payload)));
    }

    static <I, C, R, D extends HttpData> CommandSpec<I> mapped(String name, Class<I> requestType,
            Class<C> publishedType, Function<I, C> toCommand, Handler<C, R> handler, String access,
            Class<D> responseType, Function<R, D> projection) {
        return new CommandSpec<>(name, requestType, publishedType, access, responseType,
                (actor, key, payload) -> projection.apply(handler.apply(actor, key, toCommand.apply(payload))));
    }

    public String name() {
        return name;
    }

    public Class<C> type() {
        return type;
    }

    /** Historical schema identity and command-registry javaType; HTTP decoding uses type(). */
    public Class<?> publishedType() {
        return publishedType;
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
