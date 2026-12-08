package com.yifulu.market.infrastructure.mybatis.engine;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.SelectProvider;
import org.apache.ibatis.annotations.Update;

/**
 * 关系型主引擎补充写与主键行锁受控 MyBatis Mapper。
 *
 * <p>补齐跨 38 个聚合统一 {@code findForUpdate} 主键行锁、{@code PermissionRevision}/{@code SchedulerLease}
 * 通用乐观锁读写，以及清仓/批发商品修订时挂牌目录索引列的同步刷新。
 */
public interface RelationalEngineWriteMapper {

    /** 对任意受控关系表按主键执行排他行锁（命中 PRIMARY）。 */
    @SelectProvider(type = RelationalEngineSqlProvider.class, method = "lockRowById")
    String lockRowById(
            @Param("table") RelationalAggregateTable table,
            @Param("id") String id);

    /** 插入权限作用域修订号初始记录。 */
    @Insert("""
            INSERT INTO permission_revision (
                id, version, scope_type, scope_id, revision, updated_at
            ) VALUES (
                #{id}, #{version}, #{scopeType}, #{scopeId}, #{revision}, #{updatedAt}
            )
            """)
    int insertPermissionRevision(
            @Param("id") String id,
            @Param("version") long version,
            @Param("scopeType") String scopeType,
            @Param("scopeId") String scopeId,
            @Param("revision") long revision,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 基于显式版本号乐观锁更新权限作用域修订号（命中 PRIMARY）。 */
    @Update("""
            UPDATE permission_revision
            SET version = #{newVersion},
                revision = #{revision},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updatePermissionRevisionOptimistic(
            @Param("id") String id,
            @Param("newVersion") long newVersion,
            @Param("revision") long revision,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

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

    /**
     * 清仓批次或批发供货修订后，同步刷新对应挂牌的冗余检索列而不修改挂牌乐观锁版本号（命中 uk_listing_scene_target）。
     */
    @Update("""
            UPDATE listing
            SET spu_id = #{spuId},
                category_code = #{categoryCode},
                title = #{title},
                min_price_cents = #{minPriceCents}
            WHERE scene = #{scene}
              AND target_id = #{targetId}
            """)
    int syncListingCatalogIndexByTarget(
            @Param("scene") String scene,
            @Param("targetId") String targetId,
            @Param("spuId") String spuId,
            @Param("categoryCode") String categoryCode,
            @Param("title") String title,
            @Param("minPriceCents") long minPriceCents);
}
