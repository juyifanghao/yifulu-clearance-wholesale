package com.yifulu.market.domain.operations.adapter.repository;

import com.yifulu.market.domain.operations.model.aggregate.SchedulerLease;
import java.time.Instant;
import java.util.Optional;

/**
 * 分布式调度租约（{@link SchedulerLease}）关系型仓储端口。
 *
 * <p>纯领域契约，零 Spring/MyBatis/SQL 依赖；实现层通过单原子条件更新与防死锁首次写入，
 * 确保多实例并发抢锁互斥且兼容 {@code useAffectedRows=true}。
 */
public interface SchedulerLeaseRelationalRepository {

    /** 按租约名称主键查询当前租约状态（命中 PRIMARY）。 */
    Optional<SchedulerLease> findById(String leaseId);

    /**
     * 原子抢占或续期分布式调度租约。
     *
     * <p>当租约尚不存在、已由当前 {@code holderId} 持有或已到期（{@code leased_until <= now}）时成功，
     * 并推进租约截止时间至 {@code leasedUntil} 及递增版本号。
     *
     * @return {@code true} 表示成功获得或续期租约；{@code false} 表示正由其他未到期实例持有。
     */
    boolean tryAcquireOrRenew(String leaseId, String holderId, Instant now, Instant leasedUntil);

    /**
     * 提前释放分布式调度租约（仅当前持有者 {@code holderId} 可成功释放）。
     *
     * @return {@code true} 表示由当前持有者成功释放；{@code false} 表示租约不存在或非当前持有者。
     */
    boolean release(String leaseId, String holderId, Instant now);
}
