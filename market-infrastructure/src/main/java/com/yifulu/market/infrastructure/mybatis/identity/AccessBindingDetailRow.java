package com.yifulu.market.infrastructure.mybatis.identity;

/** {@code /api/me} 有效角色绑定、展开权限与关联商家摘要查询行对象。 */
public record AccessBindingDetailRow(
        String scopeType,
        String scopeId,
        String roleId,
        String roleCode,
        String permissionCode,
        String merchantOwnerId,
        String merchantLegalNameEnc,
        String merchantState,
        String merchantSellerType,
        long merchantRevision) {}
