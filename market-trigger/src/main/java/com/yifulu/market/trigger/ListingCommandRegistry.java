package com.yifulu.market.trigger;

import com.yifulu.market.cases.CommandId;
import com.yifulu.market.api.dto.CommandRequests;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.cases.Commands;
import com.yifulu.market.cases.InventoryCases;
import com.yifulu.market.cases.ListingLifecycleCases;
import java.util.List;

public final class ListingCommandRegistry {
    private ListingCommandRegistry() {
    }

    public static List<CommandSpec<?>> commands(
            ListingLifecycleCases listings,
            InventoryCases inventory) {
        return List.of(
                CommandSpec.of(CommandId.CLEARANCE_CREATE, CommandRequests.ClearanceCreateRequestDTO.class,
                        Commands.ClearanceCreate.class, "ClearanceCreate", CommandRequestMapper::from,
                        listings::clearance,
                        "merchant.clearance.create", CommandResponses.ClearanceLot.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.CLEARANCE_REVISE, CommandRequests.ClearanceReviseRequestDTO.class,
                        Commands.ClearanceRevise.class, "ClearanceRevise", CommandRequestMapper::from,
                        listings::reviseClearance,
                        "merchant.clearance.edit", CommandResponses.ClearanceLot.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.WHOLESALE_CREATE, CommandRequests.WholesaleCreateRequestDTO.class,
                        Commands.WholesaleCreate.class, "WholesaleCreate", CommandRequestMapper::from,
                        listings::wholesale,
                        "merchant.wholesale.create", CommandResponses.WholesaleOffer.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.WHOLESALE_REVISE, CommandRequests.WholesaleReviseRequestDTO.class,
                        Commands.WholesaleRevise.class, "WholesaleRevise", CommandRequestMapper::from,
                        listings::reviseWholesale,
                        "merchant.wholesale.edit", CommandResponses.WholesaleOffer.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.WHOLESALE_MIXED, ScalarRequests.MixedCreate.class, "MixedCreate",
                        listings::mixed,
                        "merchant.wholesale.create", CommandResponses.MixedBatchPolicy.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.WHOLESALE_REPRICE, CommandRequests.RepriceRequestDTO.class,
                        Commands.Reprice.class, "Reprice", CommandRequestMapper::from, listings::reprice,
                        "merchant.wholesale.edit", CommandResponses.WholesaleOffer.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.LISTING_REVIEW, ScalarRequests.ListingReview.class, "ListingReview",
                        listings::reviewListing,
                        "scene-specific platform.clearance.review or platform.wholesale.review; independent reviewer",
                        CommandResponses.Listing.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.LISTING_SUSPEND, ScalarRequests.ListingSuspend.class, "ListingSuspend",
                        listings::suspendListing,
                        "scene-specific merchant edit or platform.catalog.manage", CommandResponses.Listing.class,
                        CommandResponseMapper::from),
                CommandSpec.of(CommandId.LISTING_RESUBMIT, ScalarRequests.ListingResubmit.class, "ListingResubmit",
                        listings::resubmitListing,
                        "scene-specific merchant edit", CommandResponses.Listing.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVENTORY_VERIFY_LEGACY_RESTOCK_UNIT, VerifyLegacyRestockUnit.class,
                        "VerifyLegacyRestockUnit",
                        inventory::verifyLegacyRestockUnit, "platform.aftersales.decide",
                        CommandResponses.InventoryItem.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVENTORY_RECORD_LEGACY_STOCKTAKE, RecordLegacyStocktake.class,
                        "RecordLegacyStocktake",
                        inventory::recordLegacyStocktake, "platform.aftersales.decide",
                        CommandResponses.InventoryItem.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVENTORY_VERIFY_LEGACY_FULFILLMENT, VerifyLegacyFulfillment.class,
                        "VerifyLegacyFulfillment", inventory::verifyLegacyFulfillment, "platform.aftersales.decide",
                        CommandResponses.InventoryItem.class, CommandResponseMapper::from),
                CommandSpec.of(CommandId.INVENTORY_ADJUST, ScalarRequests.StockAdjust.class, "StockAdjust",
                        inventory::stock,
                        "merchant.inventory.adjust", CommandResponses.InventoryItem.class,
                        CommandResponseMapper::from));
    }
}
