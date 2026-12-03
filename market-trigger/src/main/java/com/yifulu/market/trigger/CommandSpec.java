package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.HttpData;
import com.yifulu.market.cases.CommandId;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Codec;
import java.util.List;
import java.util.Objects;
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
    private final String publishedName;
    private final String access;
    private final List<Class<? extends HttpData>> responseTypes;
    private final Handler<C, ? extends HttpData> handler;

    private CommandSpec(String name, Class<C> type, Class<?> publishedType, String publishedName, String access,
            List<Class<? extends HttpData>> responseTypes,
            Handler<C, ? extends HttpData> handler) {
        this.name = name;
        this.type = type;
        this.publishedType = publishedType;
        this.publishedName = publishedName;
        this.access = access;
        this.responseTypes = List.copyOf(responseTypes);
        this.handler = handler;
    }

    static <C, R, D extends HttpData> CommandSpec<C> of(CommandId command, Class<C> type, String publishedName,
            Handler<C, R> handler,
            String access, Class<D> responseType, Function<R, D> projection) {
        return of(Objects.requireNonNull(command, "command").requireHttpName(), type, publishedName, handler, access,
                responseType, projection);
    }

    static <C, R, D extends HttpData> CommandSpec<C> of(String name, Class<C> type, String publishedName,
            Handler<C, R> handler,
            String access, Class<D> responseType, Function<R, D> projection) {
        return new CommandSpec<>(name, type, type, publishedName, access, List.of(responseType),
                (actor, key, payload) -> projection.apply(handler.apply(actor, key, payload)));
    }

    static <I, C, R, D extends HttpData> CommandSpec<I> of(CommandId command, Class<I> requestType,
            Class<C> publishedType, String publishedName, Function<I, C> toCommand, Handler<C, R> handler,
            String access,
            Class<D> responseType, Function<R, D> projection) {
        return of(Objects.requireNonNull(command, "command").requireHttpName(), requestType, publishedType,
                publishedName, toCommand, handler, access, responseType, projection);
    }

    static <I, C, R, D extends HttpData> CommandSpec<I> of(String name, Class<I> requestType,
            Class<C> publishedType, String publishedName, Function<I, C> toCommand, Handler<C, R> handler,
            String access,
            Class<D> responseType, Function<R, D> projection) {
        return new CommandSpec<>(name, requestType, publishedType, publishedName, access, List.of(responseType),
                (actor, key, payload) -> projection.apply(handler.apply(actor, key, toCommand.apply(payload))));
    }

    public String name() {
        return name;
    }

    public Class<C> type() {
        return type;
    }

    C decodeRequest(Codec codec, String body) {
        if (type == publishedType)
            return codec.decode(body, type);
        Object fields = codec.parse(body);
        try {
            return codec.convert(fields, type);
        } catch (BusinessException dtoError) {
            // A later wire error can mask an earlier nested constructor error in the published contract.
            // Check that order only on rejection. A successful legacy conversion cannot admit the request.
            codec.convert(fields, publishedType);
            throw dtoError;
        }
    }

    /** Shape used to export the historical schema, including nested domain components. */
    public Class<?> publishedType() {
        return publishedType;
    }

    public String publishedName() {
        return publishedName;
    }

    public String access() {
        return access;
    }

    static <C> CommandSpec<C> of(CommandId command, Class<C> type, String publishedName, String access,
            List<Class<? extends HttpData>> variants, Handler<C, HttpData> handler) {
        return of(Objects.requireNonNull(command, "command").requireHttpName(), type, publishedName, access, variants,
                handler);
    }

    static <C> CommandSpec<C> of(String name, Class<C> type, String publishedName, String access,
            List<Class<? extends HttpData>> variants, Handler<C, HttpData> handler) {
        return new CommandSpec<>(name, type, type, publishedName, access, variants, handler);
    }

    public List<Class<? extends HttpData>> responseTypes() {
        return responseTypes;
    }

    public HttpData invoke(Actor actor, String key, Object payload) {
        return handler.apply(actor, key, type.cast(payload));
    }
}
