package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.CommandRequests;
import com.yifulu.market.api.dto.CommandResponses;
import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.cases.InventoryCases;
import com.yifulu.market.cases.ListingLifecycleCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandRequestMapper;
import com.yifulu.market.trigger.CommandResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 清仓批次、批发商品、混批策略、上架审核与库存命令控制器（13 条显式端点，含 3 条已退役库存兼容命令 422 闭环）。 */
@RestController
@RequestMapping("/api/commands")
public class ListingCommandController {
    private static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private final ListingLifecycleCases listings;
    private final InventoryCases inventory;

    public ListingCommandController(ListingLifecycleCases listings, InventoryCases inventory) {
        this.listings = Objects.requireNonNull(listings, "listings");
        this.inventory = Objects.requireNonNull(inventory, "inventory");
    }

    @CommandEndpoint("clearance.create")
    @PostMapping("/clearance.create")
    public CommandResponses.ClearanceLot createClearance(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody CommandRequests.ClearanceCreateRequestDTO request) {
        return CommandResponseMapper.from(
                listings.clearance(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("clearance.revise")
    @PostMapping("/clearance.revise")
    public CommandResponses.ClearanceLot reviseClearance(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody CommandRequests.ClearanceReviseRequestDTO request) {
        return CommandResponseMapper.from(
                listings.reviseClearance(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("wholesale.create")
    @PostMapping("/wholesale.create")
    public CommandResponses.WholesaleOffer createWholesale(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody CommandRequests.WholesaleCreateRequestDTO request) {
        return CommandResponseMapper.from(
                listings.wholesale(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("wholesale.revise")
    @PostMapping("/wholesale.revise")
    public CommandResponses.WholesaleOffer reviseWholesale(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody CommandRequests.WholesaleReviseRequestDTO request) {
        return CommandResponseMapper.from(
                listings.reviseWholesale(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("wholesale.mixed")
    @PostMapping("/wholesale.mixed")
    public CommandResponses.MixedBatchPolicy createMixedPolicy(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.MixedCreate request) {
        return CommandResponseMapper.from(listings.mixed(actor, idempotencyKey, request));
    }

    @CommandEndpoint("wholesale.reprice")
    @PostMapping("/wholesale.reprice")
    public CommandResponses.WholesaleOffer repriceWholesale(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody CommandRequests.RepriceRequestDTO request) {
        return CommandResponseMapper.from(
                listings.reprice(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("listing.review")
    @PostMapping("/listing.review")
    public CommandResponses.Listing reviewListing(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.ListingReview request) {
        return CommandResponseMapper.from(listings.reviewListing(actor, idempotencyKey, request));
    }

    @CommandEndpoint("listing.suspend")
    @PostMapping("/listing.suspend")
    public CommandResponses.Listing suspendListing(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.ListingSuspend request) {
        return CommandResponseMapper.from(listings.suspendListing(actor, idempotencyKey, request));
    }

    @CommandEndpoint("listing.resubmit")
    @PostMapping("/listing.resubmit")
    public CommandResponses.Listing resubmitListing(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.ListingResubmit request) {
        return CommandResponseMapper.from(listings.resubmitListing(actor, idempotencyKey, request));
    }

    @CommandEndpoint("inventory.verifyLegacyRestockUnit")
    @PostMapping("/inventory.verifyLegacyRestockUnit")
    public CommandResponses.InventoryItem verifyLegacyRestockUnit(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody VerifyLegacyRestockUnit request) {
        return CommandResponseMapper.from(inventory.verifyLegacyRestockUnit(actor, idempotencyKey, request));
    }

    @CommandEndpoint("inventory.recordLegacyStocktake")
    @PostMapping("/inventory.recordLegacyStocktake")
    public CommandResponses.InventoryItem recordLegacyStocktake(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody RecordLegacyStocktake request) {
        return CommandResponseMapper.from(inventory.recordLegacyStocktake(actor, idempotencyKey, request));
    }

    @CommandEndpoint("inventory.verifyLegacyFulfillment")
    @PostMapping("/inventory.verifyLegacyFulfillment")
    public CommandResponses.InventoryItem verifyLegacyFulfillment(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody VerifyLegacyFulfillment request) {
        return CommandResponseMapper.from(inventory.verifyLegacyFulfillment(actor, idempotencyKey, request));
    }

    @CommandEndpoint("inventory.adjust")
    @PostMapping("/inventory.adjust")
    public CommandResponses.InventoryItem adjustInventory(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @RequestBody ScalarRequests.StockAdjust request) {
        return CommandResponseMapper.from(inventory.stock(actor, idempotencyKey, request));
    }
}
