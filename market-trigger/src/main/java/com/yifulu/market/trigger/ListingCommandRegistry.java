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
                CommandSpec.of("clearance.create", CommandRequests.ClearanceCreateRequestDTO.class,
                        Commands.ClearanceCreate.class, "ClearanceCreate", CommandRequestMapper::from,
                        listings::clearance,
                        "merchant.clearance.create", CommandResponses.ClearanceLot.class, CommandResponseMapper::from),
                CommandSpec.of("clearance.revise", CommandRequests.ClearanceReviseRequestDTO.class,
                        Commands.ClearanceRevise.class, "ClearanceRevise", CommandRequestMapper::from,
                        listings::reviseClearance,
                        "merchant.clearance.edit", CommandResponses.ClearanceLot.class, CommandResponseMapper::from),
                CommandSpec.of("wholesale.create", CommandRequests.WholesaleCreateRequestDTO.class,
                        Commands.WholesaleCreate.class, "WholesaleCreate", CommandRequestMapper::from,
                        listings::wholesale,
                        "merchant.wholesale.create", CommandResponses.WholesaleOffer.class,
                        CommandResponseMapper::from),
                CommandSpec.of("wholesale.revise", CommandRequests.WholesaleReviseRequestDTO.class,
                        Commands.WholesaleRevise.class, "WholesaleRevise", CommandRequestMapper::from,
                        listings::reviseWholesale,
                        "merchant.wholesale.edit", CommandResponses.WholesaleOffer.class, CommandResponseMapper::from),
                CommandSpec.of("wholesale.mixed", ScalarRequests.MixedCreate.class, "MixedCreate", listings::mixed,
                        "merchant.wholesale.create", CommandResponses.MixedBatchPolicy.class,
                        CommandResponseMapper::from),
                CommandSpec.of("wholesale.reprice", CommandRequests.RepriceRequestDTO.class,
                        Commands.Reprice.class, "Reprice", CommandRequestMapper::from, listings::reprice,
                        "merchant.wholesale.edit", CommandResponses.WholesaleOffer.class, CommandResponseMapper::from),
                CommandSpec.of("listing.review", ScalarRequests.ListingReview.class, "ListingReview",
                        listings::reviewListing,
                        "scene-specific platform.clearance.review or platform.wholesale.review; independent reviewer",
                        CommandResponses.Listing.class, CommandResponseMapper::from),
                CommandSpec.of("listing.suspend", ScalarRequests.ListingSuspend.class, "ListingSuspend",
                        listings::suspendListing,
                        "scene-specific merchant edit or platform.catalog.manage", CommandResponses.Listing.class,
                        CommandResponseMapper::from),
                CommandSpec.of("listing.resubmit", ScalarRequests.ListingResubmit.class, "ListingResubmit",
                        listings::resubmitListing,
                        "scene-specific merchant edit", CommandResponses.Listing.class, CommandResponseMapper::from),
                CommandSpec.of("inventory.verifyLegacyRestockUnit", VerifyLegacyRestockUnit.class,
                        "VerifyLegacyRestockUnit",
                        inventory::verifyLegacyRestockUnit, "platform.aftersales.decide",
                        CommandResponses.InventoryItem.class, CommandResponseMapper::from),
                CommandSpec.of("inventory.recordLegacyStocktake", RecordLegacyStocktake.class, "RecordLegacyStocktake",
                        inventory::recordLegacyStocktake, "platform.aftersales.decide",
                        CommandResponses.InventoryItem.class, CommandResponseMapper::from),
                CommandSpec.of("inventory.verifyLegacyFulfillment", VerifyLegacyFulfillment.class,
                        "VerifyLegacyFulfillment", inventory::verifyLegacyFulfillment, "platform.aftersales.decide",
                        CommandResponses.InventoryItem.class, CommandResponseMapper::from),
                CommandSpec.of("inventory.adjust", ScalarRequests.StockAdjust.class, "StockAdjust", inventory::stock,
                        "merchant.inventory.adjust", CommandResponses.InventoryItem.class,
                        CommandResponseMapper::from));
    }
}
