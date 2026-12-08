package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code role_definition LEFT JOIN role_definition_permission} 扁平查询行对象。 */
public record RoleDefinitionFlatRow(
        String id,
        long version,
        String scopeType,
        String scopeId,
        String code,
        String name,
        boolean enabled,
        String permissionCode) {}
