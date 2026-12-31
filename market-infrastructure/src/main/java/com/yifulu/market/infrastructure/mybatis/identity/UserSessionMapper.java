package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Param;

/**
 * {@code user_session} 表受控原生 MyBatis Mapper。
 *
 * <p>会话主键为 Bearer Token SHA-256 摘要，无需乐观锁：直接写入、直接吊销与按过期时间分批清理，
 * 所有读写均显式命中主键或二级索引。
 */
public interface UserSessionMapper {

    /** 按令牌摘要主键点查会话：命中 PRIMARY。 */
    UserSessionRow selectById(@Param("id") String id);

    /** 单句鉴权关联点查：命中 user_session PRIMARY + user_account PRIMARY，零 phone_enc 读取。 */
    UserSessionAuthRow selectAuthSnapshotById(@Param("id") String id);

    /** 写入新会话记录。 */
    int insert(
            @Param("id") String id,
            @Param("version") long version,
            @Param("userId") String userId,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("revoked") boolean revoked,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 直接吊销单条会话（无需乐观锁）：命中 PRIMARY。 */
    int revokeById(
            @Param("id") String id,
            @Param("updatedAt") LocalDateTime updatedAt);

    /**
     * 吊销指定用户全部未吊销会话（含 ACTIVE 与已自然过期的 EXPIRED）：
     * 命中 ix_user_session_user_active (user_id, revoked, expires_at)，刻意不按 expires_at 过滤。
     */
    int revokeAllActiveAndExpiredByUserId(
            @Param("userId") String userId,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 按过期时间分批清理历史过期会话：命中 ix_user_session_expires (expires_at)。 */
    int deleteExpiredBefore(
            @Param("cutoff") LocalDateTime cutoff,
            @Param("limit") int limit);
}
