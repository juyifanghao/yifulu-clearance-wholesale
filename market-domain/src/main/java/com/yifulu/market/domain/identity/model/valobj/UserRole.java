package com.yifulu.market.domain.identity.model.valobj;

import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Objects;

/**
 * 用户角色绑定行值对象（精确映射 {@code user_role} 表复合主键与创建时间）。
 */
public record UserRole(
        String userId,
        String scopeType,
        String scopeId,
        String roleCode,
        Instant createdAt) {
    public UserRole {
        userId = Checks.text(userId, "USER_ID", 80);
        RoleScopeType parsedScope = RoleScopeType.parse(scopeType);
        scopeType = parsedScope.name();
        scopeId = parsedScope.normalizeScopeId(scopeId);
        roleCode = Checks.text(roleCode, "ROLE_CODE", 32);
        createdAt = Objects.requireNonNull(createdAt, "createdAt");
    }

    public RoleScopeType scopeTypeEnum() {
        return RoleScopeType.parse(scopeType);
    }

    public String merchantId() {
        return scopeTypeEnum().isMerchant() ? scopeId : "";
    }

    public UserRoleBinding toBinding(String bindingId) {
        return new UserRoleBinding(bindingId, 0L, userId, scopeType, scopeId, roleCode, true);
    }
}
