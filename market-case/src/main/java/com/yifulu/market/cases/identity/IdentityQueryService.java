package com.yifulu.market.cases.identity;

import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.identity.model.aggregate.UserAccount;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 当前身份与可进入工作空间。 */
@Service
@Transactional(readOnly = true)
public class IdentityQueryService {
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
            String phone,
            List<String> workspaces,
            Set<String> platformRoles,
            Set<String> permissions,
            long platformRevision,
            List<MerchantAccessView> merchants,
            List<SupplierAccessView> suppliers) {
        public IdentityView(
                String id,
                String login,
                List<String> workspaces,
                Set<String> platformRoles,
                Set<String> permissions,
                long platformRevision,
                List<MerchantAccessView> merchants,
                List<SupplierAccessView> suppliers) {
            this(id, login, "", workspaces, platformRoles, permissions, platformRevision, merchants, suppliers);
        }
    }

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;

    public IdentityQueryService(CaseSupport support) {
        this(support, support);
    }

    @Autowired
    public IdentityQueryService(ActorAuthorization authorization, ReadOnlyCaseRuntime runtime) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public IdentityView me(Actor actor) {
        return runtime.readOnly(tx -> {
            var context = authorization.accessContext(tx, actor);
            String phone = tx.find(UserAccount.class, context.userId())
                    .map(UserAccount::phone)
                    .orElse("");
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
                    phone,
                    workspaces,
                    context.platformRoles(),
                    context.platformPermissions(),
                    context.platformRevision(),
                    merchants,
                    suppliers);
        });
    }
}
