package com.yifulu.market.trigger;

import com.yifulu.market.cases.*;
import java.util.List;

public final class GovernanceCommandRegistry {
    private GovernanceCommandRegistry() {}

    public static List<CommandSpec<?>> commands(
            OperationsCases operations,
            IdentityCases identity,
            AuthorizationCases authorization
    ) {
        return List.of(
                new CommandSpec<>("evidence.upload", Commands.EvidenceUpload.class, operations::upload),
                new CommandSpec<>("finance.reconcile", Commands.Reconcile.class, operations::reconcile),
                new CommandSpec<>("platform.roles", Commands.RoleChange.class, identity::grant),
                new CommandSpec<>("platform.userStatus", Commands.UserStatusChange.class, identity::changeStatus),
                new CommandSpec<>("buyer.organization.create", Commands.BuyerOrganizationCreate.class, authorization::createBuyerOrganization),
                new CommandSpec<>("role.create", Commands.RoleCreate.class, authorization::create),
                new CommandSpec<>("role.update", Commands.RoleUpdate.class, authorization::update),
                new CommandSpec<>("role.binding", Commands.RoleBindingChange.class, authorization::bind)
        );
    }
}

