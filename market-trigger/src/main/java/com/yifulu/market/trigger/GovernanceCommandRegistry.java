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
                CommandSpec.of("evidence.upload", ScalarRequests.EvidenceUpload.class, "EvidenceUpload",
                        evidence::upload,
                        "authenticated uploader; invoice evidence requires finance permission; warehouse receipt requires platform.aftersales.decide",
                        CommandResponses.Evidence.class, CommandResponseMapper::from),
                CommandSpec.of("finance.reconcile", ScalarRequests.Reconcile.class, "Reconcile",
                        reconciliation::reconcile,
                        "platform.reconciliation.read; merchant and period filters",
                        CommandResponses.Reconciliation.class, CommandResponseMapper::from),
                CommandSpec.of("platform.roles", ScalarRequests.RoleChange.class, "RoleChange", identity::grant,
                        "ADMIN", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of("platform.userStatus", ScalarRequests.UserStatusChange.class, "UserStatusChange",
                        identity::changeStatus,
                        "ADMIN", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of("identity.deleteAccount", ScalarRequests.AccountDelete.class, "AccountDelete",
                        identity::deleteAccount,
                        "authenticated; own resource", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of("role.create", ScalarRequests.RoleCreate.class, "RoleCreate", authorization::create,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleDefinition.class, CommandResponseMapper::from),
                CommandSpec.of("role.update", ScalarRequests.RoleUpdate.class, "RoleUpdate", authorization::update,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleDefinition.class, CommandResponseMapper::from),
                CommandSpec.of("role.binding", ScalarRequests.RoleBindingChange.class, "RoleBindingChange",
                        authorization::bind,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleBinding.class, CommandResponseMapper::from));
    }
}
