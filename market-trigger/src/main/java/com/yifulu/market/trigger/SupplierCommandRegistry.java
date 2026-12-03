package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.cases.SupplierCases;
import java.util.List;

public final class SupplierCommandRegistry {
    private SupplierCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(SupplierCases suppliers) {
        return List.of(
                CommandSpec.of(CommandId.SUPPLIER_CREATE, ScalarRequests.SupplierCreate.class, "SupplierCreate",
                        suppliers::create,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.SUPPLIER_UPDATE, ScalarRequests.SupplierUpdate.class, "SupplierUpdate",
                        suppliers::update,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.SUPPLIER_SET_STATE, ScalarRequests.SupplierStateChange.class,
                        "SupplierStateChange",
                        suppliers::setState,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.SUPPLIER_SET_MEMBERS, ScalarRequests.SupplierMembersSet.class,
                        "SupplierMembersSet",
                        suppliers::setMembers,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.SUPPLIER_REVOKE_API_KEY, ScalarRequests.SupplierId.class, "SupplierId",
                        suppliers::revokeApiKey,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from));
    }
}
