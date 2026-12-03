package com.yifulu.market.domain.identity.model.aggregate;
import com.yifulu.market.domain.identity.model.valobj.IdentityErrorCode;
import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.util.Objects;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 数据库中的角色定义；权限码仍由 PermissionCatalog 约束。 */
@AggregateCode("RoleDefinition")
public record RoleDefinition(String id, long version, String scopeType, String scopeId,
        String code, String name, Set<String> permissions, boolean enabled) implements Aggregate {
    public RoleDefinition {
        Checks.text(id, "ROLE_ID", 80);
        RoleScopeType parsedScope = RoleScopeType.parse(scopeType);
        scopeType = parsedScope.name();
        scopeId = parsedScope.normalizeScopeId(scopeId);
        Checks.text(code, "ROLE_CODE", 80);
        Checks.text(name, "ROLE_NAME", 120);
        require(code.matches("[A-Z][A-Z0-9_.-]{1,79}"), IdentityErrorCode.INVALID_ROLE_CODE);
        require(permissions != null
                && permissions.stream().allMatch(Objects::nonNull)
                && PermissionCatalog.ALL.containsAll(permissions),
                IdentityErrorCode.UNKNOWN_PERMISSION_CODE);
        permissions = Set.copyOf(permissions);
    }

    public RoleScopeType scopeTypeEnum() {
        return RoleScopeType.parse(scopeType);
    }

    public AccountLifecycleState stateEnum() {
        return AccountLifecycleState.fromEnabled(enabled);
    }

    @Override
    public String merchantId() {
        return scopeTypeEnum().isMerchant() ? scopeId : "";
    }

    @Override
    public String state() {
        return stateEnum().name();
    }

    public RoleDefinition update(String nextName, Set<String> nextPermissions, boolean nextEnabled) {
        return new RoleDefinition(id, version + 1, scopeType, scopeId, code, nextName, nextPermissions, nextEnabled);
    }
}
