package com.yifulu.market.infrastructure.mybatis.payment;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Options.FlushCachePolicy;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/**
 * 通用跨聚合业务唯一占位表（{@code unique_claim}）受控原生 MyBatis Mapper。
 *
 * <p>全部点查、当前读与删除均严格命中主键 {@code (claim_namespace, claim_key)}；
 * 按归属对象列举命中覆盖索引 {@code ix_unique_claim_owner}，严禁在二级索引上执行删除。
 */
public interface UniqueClaimMapper {

    /** 按主键精确查询唯一占位记录（命中 PRIMARY）。 */
    @Select("""
            SELECT claim_namespace, claim_key, owner_id, created_at
            FROM unique_claim
            WHERE claim_namespace = #{namespace}
              AND claim_key = #{claimKey}
            """)
    UniqueClaimRow selectByPrimaryKey(
            @Param("namespace") String namespace, @Param("claimKey") String claimKey);

    /** 按主键执行共享当前读（命中 PRIMARY，用于主键冲突后穿透 REPEATABLE_READ 快照读取最新归属）。 */
    @Options(flushCache = FlushCachePolicy.TRUE)
    @Select("""
            SELECT claim_namespace, claim_key, owner_id, created_at
            FROM unique_claim
            WHERE claim_namespace = #{namespace}
              AND claim_key = #{claimKey}
            FOR SHARE
            """)
    UniqueClaimRow selectByPrimaryKeyForShare(
            @Param("namespace") String namespace, @Param("claimKey") String claimKey);

    /** 按主键执行排他当前读（命中 PRIMARY，用于删除前大小写精确校验）。 */
    @Options(flushCache = FlushCachePolicy.TRUE)
    @Select("""
            SELECT claim_namespace, claim_key, owner_id, created_at
            FROM unique_claim
            WHERE claim_namespace = #{namespace}
              AND claim_key = #{claimKey}
            FOR UPDATE
            """)
    UniqueClaimRow selectByPrimaryKeyForUpdate(
            @Param("namespace") String namespace, @Param("claimKey") String claimKey);

    /** 按命名空间与归属对象查询全部占位键（命中覆盖索引 ix_unique_claim_owner，零回表）。 */
    @Select("""
            SELECT claim_namespace, claim_key, owner_id
            FROM unique_claim
            WHERE claim_namespace = #{namespace}
              AND owner_id = #{ownerId}
            ORDER BY claim_key ASC
            """)
    List<UniqueClaimOwnerRow> selectByOwner(
            @Param("namespace") String namespace, @Param("ownerId") String ownerId);

    /** 写入业务唯一占位记录，重复键由数据库主键唯一约束兜底拦截。 */
    @Insert("""
            INSERT INTO unique_claim (claim_namespace, claim_key, owner_id, created_at)
            VALUES (#{namespace}, #{claimKey}, #{ownerId}, #{createdAt})
            """)
    int insertUniqueClaim(
            @Param("namespace") String namespace,
            @Param("claimKey") String claimKey,
            @Param("ownerId") String ownerId,
            @Param("createdAt") LocalDateTime createdAt);

    /** 按主键与归属对象精确点删唯一占位（命中 PRIMARY，严禁二级索引空删引发间隙锁死锁）。 */
    @Delete("""
            DELETE FROM unique_claim
            WHERE claim_namespace = #{namespace}
              AND claim_key = #{claimKey}
              AND owner_id = #{ownerId}
              AND CAST(claim_namespace AS BINARY) = CAST(#{namespace} AS BINARY)
              AND CAST(claim_key AS BINARY) = CAST(#{claimKey} AS BINARY)
              AND CAST(owner_id AS BINARY) = CAST(#{ownerId} AS BINARY)
            """)
    int deleteByPrimaryKeyAndOwner(
            @Param("namespace") String namespace,
            @Param("claimKey") String claimKey,
            @Param("ownerId") String ownerId);
}
