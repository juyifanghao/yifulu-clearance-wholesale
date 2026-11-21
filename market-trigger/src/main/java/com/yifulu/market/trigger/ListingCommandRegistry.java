package com.yifulu.market.trigger;

import com.yifulu.market.cases.*;
import java.util.List;

public final class ListingCommandRegistry {
    private ListingCommandRegistry() {}

    public static List<CommandSpec<?>> commands(
            ListingLifecycleCases listings,
            InventoryCases inventory
    ) {
        return List.of(
                new CommandSpec<>("clearance.create", Commands.ClearanceCreate.class, listings::clearance),
                new CommandSpec<>("clearance.revise", Commands.ClearanceRevise.class, listings::reviseClearance),
                new CommandSpec<>("wholesale.create", Commands.WholesaleCreate.class, listings::wholesale),
                new CommandSpec<>("wholesale.revise", Commands.WholesaleRevise.class, listings::reviseWholesale),
                new CommandSpec<>("wholesale.mixed", Commands.MixedCreate.class, listings::mixed),
                new CommandSpec<>("wholesale.reprice", Commands.Reprice.class, listings::reprice),
                new CommandSpec<>("listing.review", Commands.ListingReview.class, listings::reviewListing),
                new CommandSpec<>("listing.suspend", Commands.ListingSuspend.class, listings::suspendListing),
                new CommandSpec<>("listing.resubmit", Commands.ListingResubmit.class, listings::resubmitListing),
                new CommandSpec<>("inventory.adjust", Commands.StockAdjust.class, inventory::stock)
        );
    }
}

