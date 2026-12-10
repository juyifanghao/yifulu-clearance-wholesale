package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;

/** {@code user_role} 表行投影对象。 */
public record UserRoleRow(
        String userId,
        String scopeType,
        String scopeId,
        String roleCode,
        LocalDateTime createdAt) {}
