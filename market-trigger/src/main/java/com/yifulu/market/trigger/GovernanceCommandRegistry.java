package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.*;
import java.util.List;

public final class GovernanceCommandRegistry {
    private GovernanceCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(
            EvidenceCases evidence,
            ReconciliationCases reconciliation,
            IdentityCases identity,
            AuthorizationCases authorization) {
        return List.of(
                CommandSpec.of("evidence.upload", Commands.EvidenceUpload.class, evidence::upload,
                        "authenticated uploader; invoice evidence requires finance permission",
                        CommandResponses.Evidence.class, CommandResponseMapper::from),
                CommandSpec.of("finance.reconcile", Commands.Reconcile.class, reconciliation::reconcile,
                        "platform.reconciliation.read; merchant and period filters",
                        CommandResponses.Reconciliation.class, CommandResponseMapper::from),
                CommandSpec.of("platform.roles", Commands.RoleChange.class, identity::grant,
                        "ADMIN", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of("platform.userStatus", Commands.UserStatusChange.class, identity::changeStatus,
                        "ADMIN", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of("identity.deleteAccount", Commands.AccountDelete.class, identity::deleteAccount,
                        "authenticated; own resource", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of("role.create", Commands.RoleCreate.class, authorization::create,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleDefinition.class, CommandResponseMapper::from),
                CommandSpec.of("role.update", Commands.RoleUpdate.class, authorization::update,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleDefinition.class, CommandResponseMapper::from),
                CommandSpec.of("role.binding", Commands.RoleBindingChange.class, authorization::bind,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleBinding.class, CommandResponseMapper::from));
    }
}
