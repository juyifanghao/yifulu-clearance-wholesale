package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;

/** 单句 {@code user_session LEFT JOIN user_account} 鉴权投影行对象（刻意不选 {@code phone_enc}）。 */
public record UserSessionAuthRow(
        String id,
        long version,
        String userId,
        LocalDateTime expiresAt,
        boolean revoked,
        Boolean userEnabled,
        String userLogin) {}
