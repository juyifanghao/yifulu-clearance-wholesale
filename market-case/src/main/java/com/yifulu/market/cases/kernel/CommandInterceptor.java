package com.yifulu.market.cases.kernel;

/** 命令执行拦截器契约（正交组合事务结果分类、幂等重鉴权、审计出箱等横切能力）。 */
@FunctionalInterface
public interface CommandInterceptor {
    <C, R> CommandResult<R> intercept(CommandContext<C> context, CommandInterceptorChain<C, R> chain);
}
