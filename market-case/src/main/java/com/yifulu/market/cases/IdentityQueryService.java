package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.ArrayList;
import java.util.Map;
import java.util.Objects;

/** 当前身份与可进入工作空间。 */
public final class IdentityQueryService {
    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public IdentityQueryService(CaseSupport support) {
        this(support, support);
    }

    public IdentityQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public Map<String, Object> me(Actor actor) {
        return runtime.readOnly(tx -> {
            var context = authorization.accessContext(tx, actor);
            var merchants = new ArrayList<Map<String, Object>>();
            context.merchants().values().forEach(merchant -> merchants.add(Map.of(
                    "id", merchant.merchantId(),
                    "name", merchant.merchantName(),
                    "state", merchant.merchantState(),
                    "sellerType", merchant.sellerType().name(),
                    "owner", merchant.owner(),
                    "roles", merchant.roles(),
                    "permissions", merchant.permissions(),
                    "revision", merchant.revision())));
            var suppliers = new ArrayList<Map<String, Object>>();
            context.suppliers().values().forEach(sup -> suppliers.add(Map.of(
                    "id", sup.supplierId(),
                    "merchantId", sup.merchantId(),
                    "name", sup.supplierName(),
                    "state", sup.state())));
            var workspaces = context.availableWorkspaces().stream().map(Enum::name).sorted().toList();
            return Map.of(
                    "id", context.userId(),
                    "login", context.login(),
                    "workspaces", workspaces,
                    "platformRoles", context.platformRoles(),
                    "permissions", context.platformPermissions(),
                    "platformRevision", context.platformRevision(),
                    "merchants", merchants,
                    "suppliers", suppliers);
        });
    }
}
