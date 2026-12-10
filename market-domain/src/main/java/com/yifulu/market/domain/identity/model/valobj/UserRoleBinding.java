package com.yifulu.market.domain.identity.model.valobj;

import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;

/**
 * 角色绑定对外读视图与 {@code role.binding} 命令回执值对象（保持与 {@code RoleBindingResponseDTO} 100% 线缆兼容）。
 */
@AggregateCode("RoleBinding")
public record UserRoleBinding(
        String id,
        long version,
        String ownerId,
        String scopeType,
        String scopeId,
        String roleId,
        boolean enabled) {
    public UserRoleBinding {
        id = Checks.text(id, "BINDING_ID", 80);
        ownerId = Checks.text(ownerId, "USER_ID", 80);
        RoleScopeType parsedScope = RoleScopeType.parse(scopeType);
        scopeType = parsedScope.name();
        scopeId = parsedScope.normalizeScopeId(scopeId);
        roleId = Checks.text(roleId, "ROLE_ID", 80);
    }

    public RoleScopeType scopeTypeEnum() {
        return RoleScopeType.parse(scopeType);
    }

    public String merchantId() {
        return scopeTypeEnum().isMerchant() ? scopeId : "";
    }
}
