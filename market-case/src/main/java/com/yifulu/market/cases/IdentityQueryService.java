package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/** 当前身份与可进入工作空间。 */
public final class IdentityQueryService {
    public record MerchantAccessView(
            String id,
            String name,
            String state,
            String sellerType,
            boolean owner,
            Set<String> roles,
            Set<String> permissions,
            long revision) {}

    public record SupplierAccessView(String id, String merchantId, String name, String state) {}

    public record IdentityView(
            String id,
            String login,
            List<String> workspaces,
            Set<String> platformRoles,
            Set<String> permissions,
            long platformRevision,
            List<MerchantAccessView> merchants,
            List<SupplierAccessView> suppliers) {}

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public IdentityQueryService(CaseSupport support) {
        this(support, support);
    }

    public IdentityQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public IdentityView me(Actor actor) {
        return runtime.readOnly(tx -> {
            var context = authorization.accessContext(tx, actor);
            var merchants = context.merchants().values().stream()
                    .map(merchant -> new MerchantAccessView(
                            merchant.merchantId(),
                            merchant.merchantName(),
                            merchant.merchantState(),
                            merchant.sellerType().name(),
                            merchant.owner(),
                            merchant.roles(),
                            merchant.permissions(),
                            merchant.revision()))
                    .toList();
            var suppliers = context.suppliers().values().stream()
                    .map(sup -> new SupplierAccessView(
                            sup.supplierId(), sup.merchantId(), sup.supplierName(), sup.state()))
                    .toList();
            var workspaces = context.availableWorkspaces().stream().map(Enum::name).sorted().toList();
            return new IdentityView(
                    context.userId(),
                    context.login(),
                    workspaces,
                    context.platformRoles(),
                    context.platformPermissions(),
                    context.platformRevision(),
                    merchants,
                    suppliers);
        });
    }
}
