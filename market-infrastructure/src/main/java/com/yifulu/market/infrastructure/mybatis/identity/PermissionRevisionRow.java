package com.yifulu.market.infrastructure.mybatis.identity;

import java.time.LocalDateTime;

/** {@code permission_revision} 表只读映射行对象。 */
public record PermissionRevisionRow(
        String id,
        long version,
        String scopeType,
        String scopeId,
        long revision,
        LocalDateTime updatedAt) {}
