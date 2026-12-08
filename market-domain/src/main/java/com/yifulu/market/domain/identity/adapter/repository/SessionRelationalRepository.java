package com.yifulu.market.domain.identity.adapter.repository;

import com.yifulu.market.domain.identity.model.aggregate.Session;
import java.time.Instant;
import java.util.Optional;

/**
 * 用户会话（{@link Session}）规范化关系型仓储契约。
 *
 * <p>会话主键固定为 Bearer Token 的 SHA-256 十六进制摘要，数据库永不保存明文令牌。
 */
public interface SessionRelationalRepository {

    /** 按 Bearer Token 的 SHA-256 摘要精确查询会话。 */
    Optional<Session> findByTokenHash(String tokenHash);

    /** 按会话主键 ID（即令牌摘要）精确查询会话。 */
    Optional<Session> findById(String sessionId);

    /** 写入新签发会话。 */
    Session insert(Session session);

    /** 基于显式乐观锁版本号更新会话；版本冲突抛出 {@code VERSION_CONFLICT}。 */
    Session updateWithOptimisticLock(Session session, long expectedVersion);

    /**
     * 吊销指定用户全部未吊销会话（含仍有效 {@code ACTIVE} 与已自然过期 {@code EXPIRED}）。
     *
     * <p>严格对齐阶段 0 {@code Session.yaml} 不变量：不按 {@code expires_at} 过滤，
     * 全部未吊销记录统一推进至 {@code revoked = 1} 且 {@code version + 1}，返回受影响条数。
     */
    int revokeAllActiveAndExpiredByUserId(String userId);

    /** 按过期时间上限分批清理历史过期会话，返回实际删除条数。 */
    int deleteExpiredBefore(Instant cutoff, int limit);
}
