package com.yifulu.market.trigger;

import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.SupplierCases;
import java.util.List;

public final class SupplierCommandRegistry {
    private SupplierCommandRegistry() {}

    public static List<CommandSpec<?>> commands(SupplierCases suppliers) {
        return List.of(
                new CommandSpec<>("supplier.create", Commands.SupplierCreate.class, suppliers::create),
                new CommandSpec<>("supplier.update", Commands.SupplierUpdate.class, suppliers::update),
                new CommandSpec<>("supplier.setState", Commands.SupplierStateChange.class, suppliers::setState),
                new CommandSpec<>("supplier.setMembers", Commands.SupplierMembersSet.class, suppliers::setMembers),
                new CommandSpec<>("supplier.revokeApiKey", Commands.SupplierId.class, suppliers::revokeApiKey)
        );
    }
}
