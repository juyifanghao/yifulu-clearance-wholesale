package com.yifulu.market.cases.kernel;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.cases.kernel.port.ActorAuthenticator;
import com.yifulu.market.cases.kernel.port.KernelCommandReceipt;
import com.yifulu.market.types.ErrorCode;
import java.util.Optional;

/**
 * 两阶段外部渠道型写命令处理器契约：
 *
 * <ol>
 *   <li>短事务 1：现时鉴权 + 业务前置校验 + 落盘本地预占意图与 {@code PENDING} 回执后立即提交释放数据库连接；</li>
 *   <li>事务外：调用外部渠道 {@link #callExternal}（绝不占用数据库事务）；</li>
 *   <li>短事务 2：按外部渠道返回事实提交最终业务状态、审计、发件箱并 CAS 推进回执为 {@code SUCCEEDED}；
 *       若外呼超时/异常则记录 {@code UNKNOWN_OUTCOME} 且绝不释放预占资源；</li>
 *   <li>同幂等键重试：重新鉴权后触发 {@link #reconcilePending} 查单收敛为 {@code SUCCEEDED}、继续
 *       {@code UNKNOWN_OUTCOME} 或明确补偿为 {@code FAILED}，根治 {@code GAP-RECEIPT-01/02} 卡死缺陷。</li>
 * </ol>
 */
public interface TwoPhaseExternalCommandHandler<C, I, F, R> {
    CommandId commandId();

    /** 阶段 1 落盘意图对象类型，供跨重试/重启反序列化并驱动查单对账。 */
    Class<I> intentType();

    /** 最终响应对象类型。 */
    Class<R> resultType();

    /** 默认委托给 CommandBus 统一身份核验器。 */
    default void authenticate(CommandContext<C> context, ActorAuthenticator defaultAuthenticator) {
        defaultAuthenticator.authenticate(context.actor());
    }

    /** 当前权限校验（不含易变首次状态前置）：首次执行、PENDING/UNKNOWN 恢复查单、以及无独立 receiptGuard 重放均须通过。 */
    void authorize(CommandContext<C> context);

    /** 首次执行业务前置守卫（例如订单已支付、无售后冻结、未发货等）。 */
    void guard(CommandContext<C> context);

    /** 可选重放专用鉴权守卫。 */
    default Optional<ReceiptReplayGuard<C, R>> receiptGuard() {
        return Optional.empty();
    }

    /**
     * 短事务 1：持久化本地预占/意图记录，返回可序列化的外部调用意图 {@code I}。
     *
     * <p>本阶段禁止调用 {@link CommandContext#emitOutbox} 或 {@link CommandContext#recordAuditTarget}
     * （审计与出箱仅在 {@link #commitFact} 阶段同事务落盘）。
     */
    I reserveIntent(CommandContext<C> context, String receiptId);

    /** 事务外执行外部渠道调用并返回外部事实 {@code F}。 */
    F callExternal(CommandContext<C> context, I intent, String receiptId);

    /** 同幂等键针对 PENDING/UNKNOWN_OUTCOME 回执的事务外查单收敛钩子。 */
    ReconcileOutcome<F> reconcilePending(
            CommandContext<C> context,
            I intent,
            KernelCommandReceipt pendingReceipt);

    /** 短事务 2（渠道确认成功）：落盘最终业务状态并构造强类型返回结果 {@code R}。 */
    R commitFact(CommandContext<C> context, I intent, F externalFact);

    /**
     * 短事务 2（渠道明确失败）：仅当外部渠道明确确认失败时执行补偿释放；UNKNOWN 态严禁调用。
     *
     * <p>本阶段禁止暂存 {@link CommandContext#emitOutbox} 或 {@link CommandContext#recordAuditTarget}。
     */
    default void compensateFailure(CommandContext<C> context, I intent, ErrorCode errorCode, String reason) {
        // 默认无额外补偿动作；涉及库存或资金预占的业务命令应覆写释放预占。
    }

    /** 外呼超时或未知异常时向调用方抛出的受控非确定性错误码。 */
    ErrorCode unknownOutcomeErrorCode();
}
