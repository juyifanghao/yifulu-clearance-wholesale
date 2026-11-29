package com.yifulu.market.domain.identity.model.aggregate;

import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.types.Checks;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 用户在平台或某个商家的角色绑定。ownerId 是被授权用户，merchantId 是数据作用域。 */
@AggregateCode("RoleBinding")
public record RoleBinding(String id, long version, String ownerId, String scopeType, String scopeId,
        String roleId, boolean enabled) implements Aggregate {
    public RoleBinding {
        Checks.text(id, "BINDING_ID", 80);
        Checks.text(ownerId, "USER_ID", 80);
        require(Set.of("PLATFORM", "MERCHANT").contains(scopeType), "INVALID_ROLE_SCOPE");
        if (scopeType.equals("MERCHANT"))
            Checks.text(scopeId, "ROLE_SCOPE_ID", 80);
        else
            scopeId = "";
        Checks.text(roleId, "ROLE_ID", 80);
    }
    @Override
    public String merchantId() {
        return scopeType.equals("MERCHANT") ? scopeId : "";
    }
    @Override
    public String state() {
        return enabled ? "ACTIVE" : "DISABLED";
    }
    public RoleBinding enable(boolean nextEnabled) {
        return new RoleBinding(id, version + 1, ownerId, scopeType, scopeId, roleId, nextEnabled);
    }
}
