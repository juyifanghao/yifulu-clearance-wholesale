package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.SupplierCases;
import java.util.List;

public final class SupplierCommandRegistry {
    private SupplierCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(SupplierCases suppliers) {
        return List.of(
                CommandSpec.of("supplier.create", ScalarRequests.SupplierCreate.class, "SupplierCreate",
                        suppliers::create,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of("supplier.update", ScalarRequests.SupplierUpdate.class, "SupplierUpdate",
                        suppliers::update,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of("supplier.setState", ScalarRequests.SupplierStateChange.class, "SupplierStateChange",
                        suppliers::setState,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of("supplier.setMembers", ScalarRequests.SupplierMembersSet.class, "SupplierMembersSet",
                        suppliers::setMembers,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of("supplier.revokeApiKey", ScalarRequests.SupplierId.class, "SupplierId",
                        suppliers::revokeApiKey,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from));
    }
}
