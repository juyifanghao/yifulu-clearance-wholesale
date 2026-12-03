package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.AuthorizationCases;
import com.yifulu.market.cases.EvidenceCases;
import com.yifulu.market.cases.IdentityCases;
import com.yifulu.market.cases.ReconciliationCases;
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
                CommandSpec.of(CommandId.EVIDENCE_UPLOAD, ScalarRequests.EvidenceUpload.class, "EvidenceUpload",
                        evidence::upload,
                        "authenticated uploader; invoice evidence requires finance permission; warehouse receipt requires platform.aftersales.decide",
                        CommandResponses.Evidence.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.FINANCE_RECONCILE, ScalarRequests.Reconcile.class, "Reconcile",
                        reconciliation::reconcile,
                        "platform.reconciliation.read; merchant and period filters",
                        CommandResponses.Reconciliation.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.PLATFORM_ROLES, ScalarRequests.RoleChange.class, "RoleChange", identity::grant,
                        "ADMIN", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.PLATFORM_USER_STATUS, ScalarRequests.UserStatusChange.class,
                        "UserStatusChange",
                        identity::changeStatus,
                        "ADMIN", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.IDENTITY_DELETE_ACCOUNT, ScalarRequests.AccountDelete.class, "AccountDelete",
                        identity::deleteAccount,
                        "authenticated; own resource", CommandResponses.UserAccount.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.ROLE_CREATE, ScalarRequests.RoleCreate.class, "RoleCreate",
                        authorization::create,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleDefinition.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.ROLE_UPDATE, ScalarRequests.RoleUpdate.class, "RoleUpdate",
                        authorization::update,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleDefinition.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.ROLE_BINDING, ScalarRequests.RoleBindingChange.class, "RoleBindingChange",
                        authorization::bind,
                        "PLATFORM: ADMIN; MERCHANT: merchant.staff.manage within grant scope",
                        CommandResponses.RoleBinding.class, CommandResponseMapper::from));
    }
}
