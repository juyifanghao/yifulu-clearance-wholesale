package com.yifulu.market.trigger.http;

import com.yifulu.market.api.dto.catalog.ClearanceCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.ClearanceLotResponseDTO;
import com.yifulu.market.api.dto.catalog.ClearanceReviseRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingArchiveRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingResponseDTO;
import com.yifulu.market.api.dto.catalog.ListingResubmitRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedBatchPolicyResponseDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.RepriceRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleCreateRequestDTO;
import com.yifulu.market.api.dto.catalog.WholesaleOfferResponseDTO;
import com.yifulu.market.api.dto.catalog.WholesaleReviseRequestDTO;
import com.yifulu.market.api.dto.inventory.InventoryItemResponseDTO;
import com.yifulu.market.api.dto.inventory.StockAdjustRequestDTO;
import jakarta.validation.Valid;
import com.yifulu.market.cases.catalog.InventoryCases;
import com.yifulu.market.cases.catalog.ListingLifecycleCases;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.trigger.CommandRequestMapper;
import com.yifulu.market.trigger.CommandResponseMapper;
import java.util.Objects;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 清仓批次、批发商品、混批策略、上架审核与库存命令控制器（10 条显式端点）。 */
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
    public ClearanceLotResponseDTO createClearance(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ClearanceCreateRequestDTO request) {
        return CommandResponseMapper.from(
                listings.clearance(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("clearance.revise")
    @PostMapping("/clearance.revise")
    public ClearanceLotResponseDTO reviseClearance(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ClearanceReviseRequestDTO request) {
        return CommandResponseMapper.from(
                listings.reviseClearance(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("wholesale.create")
    @PostMapping("/wholesale.create")
    public WholesaleOfferResponseDTO createWholesale(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody WholesaleCreateRequestDTO request) {
        return CommandResponseMapper.from(
                listings.wholesale(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("wholesale.revise")
    @PostMapping("/wholesale.revise")
    public WholesaleOfferResponseDTO reviseWholesale(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody WholesaleReviseRequestDTO request) {
        return CommandResponseMapper.from(
                listings.reviseWholesale(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("wholesale.mixed")
    @PostMapping("/wholesale.mixed")
    public MixedBatchPolicyResponseDTO createMixedPolicy(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody MixedCreateRequestDTO request) {
        return CommandResponseMapper.from(listings.mixed(actor, idempotencyKey, request));
    }

    @CommandEndpoint("wholesale.reprice")
    @PostMapping("/wholesale.reprice")
    public WholesaleOfferResponseDTO repriceWholesale(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody RepriceRequestDTO request) {
        return CommandResponseMapper.from(
                listings.reprice(actor, idempotencyKey, CommandRequestMapper.from(request)));
    }

    @CommandEndpoint("listing.review")
    @PostMapping("/listing.review")
    public ListingResponseDTO reviewListing(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ListingReviewRequestDTO request) {
        return CommandResponseMapper.from(listings.reviewListing(actor, idempotencyKey, request));
    }

    @CommandEndpoint("listing.suspend")
    @PostMapping("/listing.suspend")
    public ListingResponseDTO suspendListing(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ListingSuspendRequestDTO request) {
        return CommandResponseMapper.from(listings.suspendListing(actor, idempotencyKey, request));
    }

    @CommandEndpoint("listing.resubmit")
    @PostMapping("/listing.resubmit")
    public ListingResponseDTO resubmitListing(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ListingResubmitRequestDTO request) {
        return CommandResponseMapper.from(listings.resubmitListing(actor, idempotencyKey, request));
    }

    @CommandEndpoint("listing.archive")
    @PostMapping("/listing.archive")
    public ListingResponseDTO archiveListing(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody ListingArchiveRequestDTO request) {
        return CommandResponseMapper.from(listings.archiveListing(actor, idempotencyKey, request));
    }

    @CommandEndpoint("inventory.adjust")
    @PostMapping("/inventory.adjust")
    public InventoryItemResponseDTO adjustInventory(
            Actor actor,
            @RequestHeader(value = IDEMPOTENCY_KEY, required = false) String idempotencyKey,
            @Valid @RequestBody StockAdjustRequestDTO request) {
        return CommandResponseMapper.from(inventory.stock(actor, idempotencyKey, request));
    }
}
