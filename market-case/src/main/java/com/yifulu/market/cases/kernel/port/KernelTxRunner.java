package com.yifulu.market.cases.kernel.port;

import java.util.function.Supplier;

/**
 * 面向关系型事务的内核执行器端口（零框架侵入，基础设施层可直接桥接 Spring TransactionTemplate）。
 */
public interface KernelTxRunner {
    /** 在当前事务中执行；若尚无活跃事务则开启新事务。 */
    <T> T inTransaction(Supplier<T> work);

    /** 强制开启独立新事务（对应 REQUIRES_NEW），用于两阶段意图落盘、事实提交与异常后回执恢复。 */
    <T> T inNewTransaction(Supplier<T> work);

    /** 在只读事务中执行查询或异常后回执恢复检查。 */
    <T> T readOnly(Supplier<T> work);

    default void runInTransaction(Runnable work) {
        inTransaction(() -> {
            work.run();
            return null;
        });
    }

    default void runInNewTransaction(Runnable work) {
        inNewTransaction(() -> {
            work.run();
            return null;
        });
    }
}
