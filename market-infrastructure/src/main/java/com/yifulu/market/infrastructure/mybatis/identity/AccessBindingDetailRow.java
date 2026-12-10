package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code /api/me} 有效静态角色绑定与关联商家摘要查询行对象。 */
public record AccessBindingDetailRow(
        String scopeType,
        String scopeId,
        String roleCode,
        String merchantOwnerId,
        String merchantLegalName,
        String merchantState,
        String merchantSellerType) {}
