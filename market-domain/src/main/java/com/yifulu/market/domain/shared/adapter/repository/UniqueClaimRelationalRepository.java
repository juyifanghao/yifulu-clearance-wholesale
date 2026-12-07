package com.yifulu.market.domain.shared.adapter.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * 通用跨聚合业务唯一占位（{@code unique_claim}）关系型仓储端口。
 *
 * <p>位于 {@code domain.shared}，严禁引入任何具体业务域依赖；通过数据库主键
 * {@code (claim_namespace, claim_key)} 唯一约束兜底跨聚合全局防重，并强制按主键精确点删避免间隙锁死锁。
 */
public interface UniqueClaimRelationalRepository {

    /**
     * 在指定命名空间下抢占唯一业务键。
     *
     * <p>若命中主键冲突：当且仅当现存占位与本次入参的 {@code (namespace, claimKey, ownerId)} 大小写完全一致时
     * 幂等返回 {@code false}；若已被其他归属对象或大小写冲突键占用，则抛出 {@code CommonErrorCode.UNIQUE_CLAIM_CONFLICT}。
     *
     * @return {@code true} 表示本次新抢占成功；{@code false} 表示已由同一归属对象幂等持有
     */
    boolean acquire(String namespace, String claimKey, String ownerId, Instant createdAt);

    /** 按主键精确查询唯一占位的当前归属对象 ID（大小写敏感核验）。 */
    Optional<String> findOwner(String namespace, String claimKey);

    /** 按命名空间与归属对象查询全部占位键（命中覆盖索引 {@code ix_unique_claim_owner}）。 */
    List<String> listKeysByOwner(String namespace, String ownerId);

    /**
     * 按主键 {@code (namespace, claimKey)} 与预期归属对象精确点删唯一占位。
     *
     * <p>严禁在二级索引上执行空删，避免 InnoDB 间隙锁竞争与死锁。
     *
     * @return {@code true} 表示命中并释放 1 条占位；{@code false} 表示不存在或归属不匹配
     */
    boolean releaseByPrimaryKey(String namespace, String claimKey, String expectedOwnerId);
}
