package com.yifulu.market.infrastructure.mybatis.row;

/** /api/me 角色绑定查询行对象。 */
public record MeRoleBindingRow(
        String bindingId,
        String scopeType,
        String scopeId,
        String roleId,
        String roleCode,
        String roleName) {}
