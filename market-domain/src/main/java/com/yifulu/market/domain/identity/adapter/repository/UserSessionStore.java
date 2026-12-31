package com.yifulu.market.domain.identity.adapter.repository;

import com.yifulu.market.domain.identity.model.aggregate.Session;
import java.time.Instant;
import java.util.Optional;

/**
 * 用户 Bearer 会话（{@link Session}）强类型持久化端口（纯 JDK 零框架依赖）。
 *
 * <p>会话主键固定为 Bearer Token 的 SHA-256 摘要，无需乐观锁：直接 {@code INSERT}、
 * 直接 {@code UPDATE revoked = 1} 与按过期时间分批清理。
 */
public interface UserSessionStore {

    /** 单句 {@code user_session LEFT JOIN user_account} 鉴权快照（零 {@code phone_enc} 解密）。 */
    record AuthSnapshot(
            String sessionId,
            long version,
            String userId,
            Instant expiresAt,
            boolean revoked,
            Boolean userEnabled,
            String userLogin) {
        public boolean userPresent() {
            return userEnabled != null;
        }

        public boolean isAnonymizedDeleted() {
            return userLogin != null && userLogin.startsWith("deleted_");
        }
    }

    /** 写入新签发会话。 */
    void insert(Session session);

    /** 按会话主键（Bearer Token SHA-256 摘要）点查会话（命中 PRIMARY）。 */
    Optional<Session> findById(String tokenHash);

    /** 单句关联查询会话及所属账号鉴权状态（命中 {@code user_session.PRIMARY} + {@code user_account.PRIMARY}，零 PII 解密）。 */
    Optional<AuthSnapshot> findAuthSnapshotById(String tokenHash);

    /** 直接吊销指定会话（{@code WHERE id = #{id} AND revoked = 0}，无乐观锁），实际更新返回 {@code true}。 */
    boolean revokeById(String tokenHash);

    /**
     * 吊销指定用户全部未吊销会话（含有效与已自然过期会话，命中 {@code ix_user_session_user_active}）。
     *
     * @return 实际吊销条数
     */
    int revokeAllByUserId(String userId);

    /** 按过期时间上限分批清理历史过期会话（命中 {@code ix_user_session_expires}），返回实际删除条数。 */
    int deleteExpiredBefore(Instant cutoff, int limit);
}
