package com.yifulu.market.infrastructure.mybatis.engine;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.SelectProvider;
import org.apache.ibatis.annotations.Update;

/**
 * 关系型主引擎补充写与主键行锁受控 MyBatis Mapper。
 *
 * <p>补齐跨 27 个现役聚合统一 {@code findForUpdate} 主键行锁与 {@code SchedulerLease} 通用乐观锁读写。
 */
public interface RelationalEngineWriteMapper {

    /** 对任意受控关系表按主键执行排他行锁（命中 PRIMARY）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "lockRowById")
    String lockRowById(
            @Param("table") RelationalAggregateTable table,
            @Param("id") String id);

    /** 插入分布式调度租约初始记录。 */
    @Insert("""
            INSERT INTO scheduler_lease (
                id, version, holder_id, leased_until, updated_at
            ) VALUES (
                #{id}, #{version}, #{holderId}, #{leasedUntil}, #{updatedAt}
            )
            """)
    int insertSchedulerLease(
            @Param("id") String id,
            @Param("version") long version,
            @Param("holderId") String holderId,
            @Param("leasedUntil") LocalDateTime leasedUntil,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 基于显式版本号乐观锁更新分布式调度租约（命中 PRIMARY）。 */
    @Update("""
            UPDATE scheduler_lease
            SET version = #{newVersion},
                holder_id = #{holderId},
                leased_until = #{leasedUntil},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateSchedulerLeaseOptimistic(
            @Param("id") String id,
            @Param("newVersion") long newVersion,
            @Param("holderId") String holderId,
            @Param("leasedUntil") LocalDateTime leasedUntil,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);
}
