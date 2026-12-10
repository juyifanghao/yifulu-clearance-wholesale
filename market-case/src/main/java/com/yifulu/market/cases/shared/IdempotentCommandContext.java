package com.yifulu.market.cases.shared;

import java.util.Objects;
import java.util.Optional;

/** 声明式 {@link IdempotentCommand} 线程作用域上下文，衔接 AOP 入口切面与 {@link CommandKernel} 幂等回执链路。 */
public final class IdempotentCommandContext {
    private static final ThreadLocal<Invocation> CURRENT = new ThreadLocal<>();

    public record Invocation(String command, String idempotencyKey) {}

    public static final class Scope implements AutoCloseable {
        private final Invocation previous;
        private boolean closed;

        private Scope(Invocation previous) {
            this.previous = previous;
        }

        @Override
        public void close() {
            if (closed) {
                return;
            }
            closed = true;
            if (previous == null) {
                CURRENT.remove();
            } else {
                CURRENT.set(previous);
            }
        }
    }

    private IdempotentCommandContext() {
    }

    public static Scope open(String command, String idempotencyKey) {
        Objects.requireNonNull(command, "command");
        Invocation previous = CURRENT.get();
        CURRENT.set(new Invocation(command, idempotencyKey));
        return new Scope(previous);
    }

    public static Optional<Invocation> current() {
        return Optional.ofNullable(CURRENT.get());
    }
}
