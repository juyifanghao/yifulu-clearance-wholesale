package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Param;

/** 分布式调度租约表（{@code scheduler_lease}）原生受控 MyBatis Mapper。 */
public interface SchedulerLeaseMapper {

    /** 按租约主键点查当前租约状态（命中 PRIMARY）。 */
    SchedulerLeaseRow selectById(@Param("id") String id);

    /** 首次抢占写入租约记录（主键已存在时静默返回 0，无死锁风险）。 */
    int insertIgnoreLease(
            @Param("id") String id,
            @Param("holderId") String holderId,
            @Param("leasedUntil") LocalDateTime leasedUntil,
            @Param("now") LocalDateTime now);

    /**
     * 单原子条件更新实现已存在租约的同持有者续期或过期接管（命中 PRIMARY）。
     *
     * <p>通过 {@code version = version + 1} 兼容 {@code useAffectedRows=true}，
     * 通过 {@code COLLATE utf8mb4_bin} 保证 {@code holder_id} 大小写严格隔离。
     */
    int tryRenewOrTakeover(
            @Param("id") String id,
            @Param("holderId") String holderId,
            @Param("now") LocalDateTime now,
            @Param("leasedUntil") LocalDateTime leasedUntil);

    /** 插入分布式调度租约初始记录（供统一聚合仓储新建路径使用）。 */
    int insertSchedulerLease(
            @Param("id") String id,
            @Param("version") long version,
            @Param("holderId") String holderId,
            @Param("leasedUntil") LocalDateTime leasedUntil,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 基于显式版本号乐观锁更新分布式调度租约（命中 PRIMARY）。 */
    int updateSchedulerLeaseOptimistic(
            @Param("id") String id,
            @Param("newVersion") long newVersion,
            @Param("holderId") String holderId,
            @Param("leasedUntil") LocalDateTime leasedUntil,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /**
     * 仅当前持有者本人可提前释放租约（命中 PRIMARY，兼容 {@code useAffectedRows=true}）。
     */
    int releaseOwnedLease(
            @Param("id") String id,
            @Param("holderId") String holderId,
            @Param("now") LocalDateTime now);
}
