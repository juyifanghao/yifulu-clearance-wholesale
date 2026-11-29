package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.SupplierCases;
import java.util.List;

public final class SupplierCommandRegistry {
    private SupplierCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(SupplierCases suppliers) {
        return List.of(
                CommandSpec.of("supplier.create", Commands.SupplierCreate.class, suppliers::create,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of("supplier.update", Commands.SupplierUpdate.class, suppliers::update,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of("supplier.setState", Commands.SupplierStateChange.class, suppliers::setState,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of("supplier.setMembers", Commands.SupplierMembersSet.class, suppliers::setMembers,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from),
                CommandSpec.of("supplier.revokeApiKey", Commands.SupplierId.class, suppliers::revokeApiKey,
                        "merchant.staff.manage", CommandResponses.Supplier.class, CommandResponseMapper::from));
    }
}
