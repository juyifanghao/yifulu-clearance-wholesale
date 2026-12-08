package com.yifulu.market.cases.kernel;

/**
 * 已提交回执重放专用现时鉴权守卫。
 *
 * <p>用于区分"首次执行业务前置条件守卫"与"重放时的当前权限/归属校验"，
 * 避免合法操作人在聚合进入终态后重放旧幂等键时误撞首次状态守卫。
 */
@FunctionalInterface
public interface ReceiptReplayGuard<C, R> {
    void verify(CommandContext<C> context, R committedResult);
}
