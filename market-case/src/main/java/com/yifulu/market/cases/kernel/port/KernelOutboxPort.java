package com.yifulu.market.cases.kernel.port;

import java.util.List;

/** 业务同事务追加发件箱事件端口。 */
public interface KernelOutboxPort {
    void append(KernelOutboxRecord event);

    default void appendAll(List<KernelOutboxRecord> events) {
        for (KernelOutboxRecord event : events) {
            append(event);
        }
    }
}
