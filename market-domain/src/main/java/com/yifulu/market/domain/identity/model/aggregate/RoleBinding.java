package com.yifulu.market.domain.identity.model.aggregate;

import com.yifulu.market.domain.identity.model.valobj.AccountLifecycleState;
import com.yifulu.market.domain.identity.model.valobj.RoleScopeType;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;

/** 用户在平台或某个商家的角色绑定。ownerId 是被授权用户，merchantId 是数据作用域。 */
@AggregateCode("RoleBinding")
public record RoleBinding(String id, long version, String ownerId, String scopeType, String scopeId,
        String roleId, boolean enabled) implements Aggregate {
    public RoleBinding {
        Checks.text(id, "BINDING_ID", 80);
        Checks.text(ownerId, "USER_ID", 80);
        RoleScopeType parsedScope = RoleScopeType.parse(scopeType);
        scopeType = parsedScope.name();
        scopeId = parsedScope.normalizeScopeId(scopeId);
        Checks.text(roleId, "ROLE_ID", 80);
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

    public RoleBinding enable(boolean nextEnabled) {
        return new RoleBinding(id, version + 1, ownerId, scopeType, scopeId, roleId, nextEnabled);
    }
}
