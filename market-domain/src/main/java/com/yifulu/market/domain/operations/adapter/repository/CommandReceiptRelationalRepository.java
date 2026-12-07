package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import java.time.Instant;
import java.util.Optional;

/**
 * 写命令幂等回执（{@link CommandReceipt}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖；实现层负责：
 * <ul>
 *   <li>{@code result_enc} 严格绑定 {@code ("command_receipt", id, "result_enc")} AAD 加密；</li>
 *   <li>基于主键唯一约束的并发幂等占位（{@link #insertIfAbsent(CommandReceipt)}），杜绝原始 SQL 异常泄漏；</li>
 *   <li>基于显式 {@code ownerId} 的跨操作人重放隔离与两阶段回执乐观锁流转。</li>
 * </ul>
 */
public interface CommandReceiptRelationalRepository {

    /** 按回执主键查询幂等回执（命中 PRIMARY）。 */
    Optional<CommandReceipt> findById(String receiptId);

    /** 按回执主键与操作人 ID 隔离查询，显式阻断跨操作人重放越权（命中 PRIMARY）。 */
    Optional<CommandReceipt> findByIdAndOwnerId(String receiptId, String ownerId);

    /**
     * 原子抢占写入幂等回执（仅在回执主键尚不存在时写入）。
     *
     * @return {@code true} 表示本次占位成功；{@code false} 表示同主键回执已存在（主键冲突）。
     */
    boolean insertIfAbsent(CommandReceipt receipt);

    /** 基于显式预期版本号执行乐观锁更新（支持两阶段待定态回执流转至终态）。 */
    void updateWithOptimisticLock(CommandReceipt receipt, long expectedVersion);

    /** 按操作人 ID 执行回执复合游标分页查询（命中 {@code ix_command_receipt_owner_created}）。 */
    OperationsKeysetPage<CommandReceipt> listByOwnerKeyset(
            String ownerId, Instant cursorCreatedAt, String cursorId, int limit);

    /** 按保留截止时间批量清理过期回执（命中 {@code ix_command_receipt_created}），返回实际删除条数。 */
    int deleteCreatedBefore(Instant cutoff, int limit);
}
