package com.yifulu.market.trigger;

import com.yifulu.market.api.dto.*;
import com.yifulu.market.cases.*;
import java.util.List;

public final class ListingCommandRegistry {
    private ListingCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(
            ListingLifecycleCases listings,
            InventoryCases inventory) {
        return List.of(
                CommandSpec.mapped("clearance.create", CommandRequests.ClearanceCreateRequestDTO.class,
                        Commands.ClearanceCreate.class, CommandRequestMapper::from, listings::clearance,
                        "merchant.clearance.create", CommandResponses.ClearanceLot.class, CommandResponseMapper::from),
                CommandSpec.mapped("clearance.revise", CommandRequests.ClearanceReviseRequestDTO.class,
                        Commands.ClearanceRevise.class, CommandRequestMapper::from, listings::reviseClearance,
                        "merchant.clearance.edit", CommandResponses.ClearanceLot.class, CommandResponseMapper::from),
                CommandSpec.mapped("wholesale.create", CommandRequests.WholesaleCreateRequestDTO.class,
                        Commands.WholesaleCreate.class, CommandRequestMapper::from, listings::wholesale,
                        "merchant.wholesale.create", CommandResponses.WholesaleOffer.class,
                        CommandResponseMapper::from),
                CommandSpec.mapped("wholesale.revise", CommandRequests.WholesaleReviseRequestDTO.class,
                        Commands.WholesaleRevise.class, CommandRequestMapper::from, listings::reviseWholesale,
                        "merchant.wholesale.edit", CommandResponses.WholesaleOffer.class, CommandResponseMapper::from),
                CommandSpec.of("wholesale.mixed", Commands.MixedCreate.class, listings::mixed,
                        "merchant.wholesale.create", CommandResponses.MixedBatchPolicy.class,
                        CommandResponseMapper::from),
                CommandSpec.mapped("wholesale.reprice", CommandRequests.RepriceRequestDTO.class,
                        Commands.Reprice.class, CommandRequestMapper::from, listings::reprice,
                        "merchant.wholesale.edit", CommandResponses.WholesaleOffer.class, CommandResponseMapper::from),
                CommandSpec.of("listing.review", Commands.ListingReview.class, listings::reviewListing,
                        "scene-specific platform.clearance.review or platform.wholesale.review; independent reviewer",
                        CommandResponses.Listing.class, CommandResponseMapper::from),
                CommandSpec.of("listing.suspend", Commands.ListingSuspend.class, listings::suspendListing,
                        "scene-specific merchant edit or platform.catalog.manage", CommandResponses.Listing.class,
                        CommandResponseMapper::from),
                CommandSpec.of("listing.resubmit", Commands.ListingResubmit.class, listings::resubmitListing,
                        "scene-specific merchant edit", CommandResponses.Listing.class, CommandResponseMapper::from),
                CommandSpec.of("inventory.adjust", Commands.StockAdjust.class, inventory::stock,
                        "merchant.inventory.adjust", CommandResponses.InventoryItem.class,
                        CommandResponseMapper::from));
    }
}
