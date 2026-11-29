package com.yifulu.market.domain.identity.model.aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import java.time.Instant;
/** id 为随机 bearer token 的 SHA-256；数据库不保存明文会话。 */
@AggregateCode("Session")
public record Session(String id, long version, String ownerId, Instant expiresAt,
        boolean revoked) implements Aggregate {
    public Session revoke() {
        return new Session(id, version + 1, ownerId, expiresAt, true);
    }
}
