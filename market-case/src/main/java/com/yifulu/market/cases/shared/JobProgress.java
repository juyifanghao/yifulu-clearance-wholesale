package com.yifulu.market.cases.shared;

import java.util.Objects;
import java.util.function.Supplier;

/** Reports work completed by this scheduler thread; unrelated manual runs cannot mask a stuck tick. */
public final class JobProgress {
    private static final ThreadLocal<Runnable> HEARTBEAT = new ThreadLocal<>();

    public static void run(Runnable task, Runnable heartbeat) {
        Objects.requireNonNull(task, "task");
        call(() -> {
            task.run();
            return null;
        }, heartbeat);
    }

    public static <T> T call(Supplier<T> task, Runnable heartbeat) {
        Objects.requireNonNull(task, "task");
        Runnable previous = HEARTBEAT.get();
        Runnable combined = previous == null || heartbeat == null
                ? (heartbeat != null ? heartbeat : previous)
                : () -> {
                    previous.run();
                    heartbeat.run();
                };
        HEARTBEAT.set(combined);
        try {
            return task.get();
        } finally {
            if (previous == null)
                HEARTBEAT.remove();
            else
                HEARTBEAT.set(previous);
        }
    }

    public static void advanced() {
        Runnable heartbeat = HEARTBEAT.get();
        if (heartbeat != null)
            heartbeat.run();
    }

    private JobProgress() {
    }
}
