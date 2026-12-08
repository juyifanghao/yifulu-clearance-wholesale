package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;

/** {@code user_session} 表只读映射行对象。 */
public record UserSessionRow(
        String id,
        long version,
        String userId,
        LocalDateTime expiresAt,
        boolean revoked) {}
