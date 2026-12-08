package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/**
 * {@code user_session} 表受控原生 MyBatis Mapper。
 *
 * <p>会话主键为 Bearer Token SHA-256 摘要，批量吊销与过期清理均显式命中二级索引。
 */
public interface UserSessionMapper {

    /** 按令牌摘要主键点查会话：命中 PRIMARY。 */
    @Select("""
            SELECT id,
                   version,
                   user_id,
                   expires_at,
                   revoked
            FROM user_session
            WHERE id = #{id}
            """)
    UserSessionRow selectById(@Param("id") String id);

    /** 写入新会话记录。 */
    @Insert("""
            INSERT INTO user_session (
                id, version, user_id, expires_at, revoked, created_at, updated_at
            ) VALUES (
                #{id}, #{version}, #{userId}, #{expiresAt}, #{revoked}, #{createdAt}, #{updatedAt}
            )
            """)
    int insert(
            @Param("id") String id,
            @Param("version") long version,
            @Param("userId") String userId,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("revoked") boolean revoked,
            @Param("createdAt") LocalDateTime createdAt,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 显式乐观锁更新会话：WHERE id = #{id} AND version = #{expectedVersion}。 */
    @Update("""
            UPDATE user_session
            SET version = version + 1,
                expires_at = #{expiresAt},
                revoked = #{revoked},
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateOptimistic(
            @Param("id") String id,
            @Param("expiresAt") LocalDateTime expiresAt,
            @Param("revoked") boolean revoked,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /**
     * 吊销指定用户全部未吊销会话（含 ACTIVE 与已自然过期的 EXPIRED）：
     * 命中 ix_user_session_user_active (user_id, revoked, expires_at)，刻意不按 expires_at 过滤。
     */
    @Update("""
            UPDATE user_session
            SET revoked = 1,
                version = version + 1,
                updated_at = #{updatedAt}
            WHERE user_id = #{userId}
              AND revoked = 0
            """)
    int revokeAllActiveAndExpiredByUserId(
            @Param("userId") String userId,
            @Param("updatedAt") LocalDateTime updatedAt);

    /** 按过期时间分批清理历史过期会话：命中 ix_user_session_expires (expires_at)。 */
    @Delete("""
            DELETE FROM user_session
            WHERE expires_at < #{cutoff}
            ORDER BY expires_at ASC
            LIMIT #{limit}
            """)
    int deleteExpiredBefore(
            @Param("cutoff") LocalDateTime cutoff,
            @Param("limit") int limit);
}
