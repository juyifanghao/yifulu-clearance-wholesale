package com.yifulu.market.cases;

/** Reports work completed by this scheduler thread; unrelated manual runs cannot mask a stuck tick. */
public final class JobProgress {
    private static final ThreadLocal<Runnable> HEARTBEAT = new ThreadLocal<>();

    public static void run(Runnable task, Runnable heartbeat) {
        Runnable previous = HEARTBEAT.get();
        HEARTBEAT.set(heartbeat);
        try {
            task.run();
        } finally {
            if (previous == null)
                HEARTBEAT.remove();
            else
                HEARTBEAT.set(previous);
        }
    }

    static void advanced() {
        Runnable heartbeat = HEARTBEAT.get();
        if (heartbeat != null)
            heartbeat.run();
    }

    private JobProgress() {
    }
}
