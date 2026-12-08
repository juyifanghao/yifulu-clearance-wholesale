package com.yifulu.market.infrastructure.mybatis.operations;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 分布式调度租约表（{@code scheduler_lease}）原生受控 MyBatis Mapper。 */
public interface SchedulerLeaseMapper {

    /** 按租约主键点查当前租约状态（命中 PRIMARY）。 */
    @Select("""
            SELECT id,
                   version,
                   holder_id,
                   leased_until,
                   updated_at
            FROM scheduler_lease
            WHERE id = #{id}
            """)
    SchedulerLeaseRow selectById(@Param("id") String id);

    /** 首次抢占写入租约记录（主键已存在时静默返回 0，无死锁风险）。 */
    @Insert("""
            INSERT IGNORE INTO scheduler_lease (
                id,
                version,
                holder_id,
                leased_until,
                updated_at
            ) VALUES (
                #{id},
                0,
                #{holderId},
                #{leasedUntil},
                #{now}
            )
            """)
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
    @Update("""
            UPDATE scheduler_lease
            SET holder_id = #{holderId},
                leased_until = #{leasedUntil},
                updated_at = #{now},
                version = version + 1
            WHERE id = #{id}
              AND id COLLATE utf8mb4_bin = #{id}
              AND (holder_id COLLATE utf8mb4_bin = #{holderId} OR leased_until <= #{now})
            """)
    int tryRenewOrTakeover(
            @Param("id") String id,
            @Param("holderId") String holderId,
            @Param("now") LocalDateTime now,
            @Param("leasedUntil") LocalDateTime leasedUntil);

    /**
     * 仅当前持有者本人可提前释放租约（命中 PRIMARY，兼容 {@code useAffectedRows=true}）。
     */
    @Update("""
            UPDATE scheduler_lease
            SET leased_until = #{now},
                updated_at = #{now},
                version = version + 1
            WHERE id = #{id}
              AND id COLLATE utf8mb4_bin = #{id}
              AND holder_id COLLATE utf8mb4_bin = #{holderId}
            """)
    int releaseOwnedLease(
            @Param("id") String id,
            @Param("holderId") String holderId,
            @Param("now") LocalDateTime now);
}
