package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code role_binding} 表只读映射行对象。 */
public record RoleBindingRow(
        String id,
        long version,
        String userId,
        String scopeType,
        String scopeId,
        String roleId,
        boolean enabled) {}
