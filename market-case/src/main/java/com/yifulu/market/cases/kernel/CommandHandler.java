package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.kernel.port.ActorAuthenticator;
import java.util.Optional;

/**
 * 单阶段事务型写命令处理器契约。
 *
 * <p>业务状态变更、回执落盘、审计日志与发件箱事件在同一关系型事务中原子提交。
 */
public interface CommandHandler<C, R> {
    /** 绑定的全仓权威写命令枚举标识。 */
    CommandId commandId();

    /** 强类型响应载荷类，用于回执编解码与类型一致性校验。 */
    Class<R> resultType();

    /** 默认委托给 CommandBus 统一身份核验器；供应商 API Key 等无会话命令可覆写。 */
    default void authenticate(CommandContext<C> context, ActorAuthenticator defaultAuthenticator) {
        defaultAuthenticator.authenticate(context.actor());
    }

    /** 首次执行权限与业务前置守卫；若未定义独立 {@link #receiptGuard()}，命中重放时也会重新执行。 */
    void guard(CommandContext<C> context);

    /**
     * 可选重放专用鉴权守卫：
     * 命中历史 SUCCEEDED 回执时，在当前最新权限状态下重新执行本守卫而非首次业务前置守卫。
     */
    default Optional<ReceiptReplayGuard<C, R>> receiptGuard() {
        return Optional.empty();
    }

    /** 在事务边界内执行领域操作并返回强类型响应。 */
    R handle(CommandContext<C> context);
}
