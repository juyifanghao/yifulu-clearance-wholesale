package com.yifulu.market.cases.kernel;

/** 命令拦截器执行链节点。 */
@FunctionalInterface
public interface CommandInterceptorChain<C, R> {
    CommandResult<R> proceed(CommandContext<C> context);
}
