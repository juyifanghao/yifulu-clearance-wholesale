package com.yifulu.market.domain.identity.model.valobj;

import com.yifulu.market.types.Checks;
import java.util.Set;

/**
 * 固定枚举角色对外读视图值对象（对应 {@code GET /api/resources/roles} 与 {@code RoleDefinitionResponseDTO}）。
 */
public record StaticRoleView(
        String id,
        long version,
        String scopeType,
        String scopeId,
        String code,
        String name,
        Set<String> permissions,
        boolean enabled) {
    public StaticRoleView {
        id = Checks.text(id, "ROLE_ID", 80);
        RoleScopeType parsedScope = RoleScopeType.parse(scopeType);
        scopeType = parsedScope.name();
        scopeId = parsedScope.normalizeScopeId(scopeId);
        code = Checks.text(code, "ROLE_CODE", 80);
        name = Checks.text(name, "ROLE_NAME", 120);
        permissions = Set.copyOf(permissions);
    }

    public RoleScopeType scopeTypeEnum() {
        return RoleScopeType.parse(scopeType);
    }

    public String merchantId() {
        return scopeTypeEnum().isMerchant() ? scopeId : "";
    }
}
