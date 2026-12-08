package com.yifulu.market.cases.kernel.port;

import java.time.Instant;
import java.util.Optional;

/**
 * 面向关系型表 {@code command_receipts} 的幂等回执存储端口。
 *
 * <p>以 {@code (commandName, idempotencyKey)} 为唯一键，配合悲观行锁与乐观锁版本保证并发单次生效。
 */
public interface CommandReceiptStore {
    /** 按 (commandName, idempotencyKey) 精确读取回执（只读恢复路径使用）。 */
    Optional<KernelCommandReceipt> find(String commandName, String idempotencyKey);

    /** 按 (commandName, idempotencyKey) 悲观锁查询（对应 SQL SELECT ... FOR UPDATE）。 */
    Optional<KernelCommandReceipt> findForUpdate(String commandName, String idempotencyKey);

    /**
     * 原子抢占写入 PENDING 意图回执（对应唯一索引 INSERT）。
     *
     * @return {@code true} 表示本次抢占成功；{@code false} 表示同键回执已存在。
     */
    boolean tryAcquirePending(KernelCommandReceipt pendingReceipt);

    /**
     * 在当前事务内基于乐观锁 {@code expectedVersion} 将 {@code PENDING} 或 {@code UNKNOWN_OUTCOME} 回执推进为
     * {@code SUCCEEDED}。回执不存在、版本不匹配或当前已处于终态（{@code SUCCEEDED}/{@code FAILED}）时须抛出
     * {@code CommonErrorCode.VERSION_CONFLICT}。
     */
    KernelCommandReceipt markSucceeded(
            String commandName,
            String idempotencyKey,
            long expectedVersion,
            String resultType,
            String resultPayload,
            Instant updatedAt);

    /**
     * 基于乐观锁 {@code expectedVersion} 将 {@code PENDING} 回执标记为 {@code UNKNOWN_OUTCOME}，保留意图载荷待后续查单收敛。
     * 回执不存在、版本不匹配或当前状态非 {@code PENDING} 时须抛出 {@code CommonErrorCode.VERSION_CONFLICT}。
     */
    KernelCommandReceipt markUnknownOutcome(
            String commandName,
            String idempotencyKey,
            long expectedVersion,
            String failureCode,
            Instant updatedAt);

    /**
     * 基于乐观锁 {@code expectedVersion} 将 {@code PENDING} 或 {@code UNKNOWN_OUTCOME} 回执收敛为 {@code FAILED} 终态。
     * 回执不存在、版本不匹配或当前已处于终态（{@code SUCCEEDED}/{@code FAILED}）时须抛出
     * {@code CommonErrorCode.VERSION_CONFLICT}。
     */
    KernelCommandReceipt markFailed(
            String commandName,
            String idempotencyKey,
            long expectedVersion,
            String failureCode,
            Instant updatedAt);
}
