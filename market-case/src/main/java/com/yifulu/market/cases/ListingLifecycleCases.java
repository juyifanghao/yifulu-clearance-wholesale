package com.yifulu.market.cases;

import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓批次、批发 Offer、审核/下架和内容修订。 */
public final class ListingLifecycleCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final ClearanceListingFlow clearanceFlow;
    private final WholesaleListingFlow wholesaleFlow;

    public ListingLifecycleCases(CaseSupport support) {
        this(support, support, support, support);
    }

    public ListingLifecycleCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.clearanceFlow = new ClearanceListingFlow(this.commandKernel, this.authorization, this.eventJournal,
                this.runtime);
        this.wholesaleFlow = new WholesaleListingFlow(this.commandKernel, this.authorization, this.eventJournal,
                this.runtime);
    }

    public ClearanceLot clearance(Actor actor, String key, Commands.ClearanceCreate command) {
        return clearanceFlow.clearance(actor, key, command);
    }

    public MixedBatchPolicy mixed(Actor actor, String key, ScalarRequests.MixedCreate command) {
        return wholesaleFlow.mixed(actor, key, command);
    }

    public WholesaleOffer wholesale(Actor actor, String key, Commands.WholesaleCreate command) {
        return wholesaleFlow.wholesale(actor, key, command);
    }

    public Listing reviewListing(Actor actor, String key, ScalarRequests.ListingReview command) {
        return commandKernel.write(actor, CommandId.LISTING_REVIEW, key, command, Listing.class, tx -> {
            authorization.platformAny(tx, actor,
                    Set.of(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW, PermissionCatalog.PLATFORM_WHOLESALE_REVIEW));
            var listing = tx.get(Listing.class, command.listingId());
            boolean clearanceScene = listing.sceneEnum() == MarketScene.CLEARANCE;
            authorization.platform(
                    tx,
                    actor,
                    clearanceScene
                            ? PermissionCatalog.PLATFORM_CLEARANCE_REVIEW
                            : PermissionCatalog.PLATFORM_WHOLESALE_REVIEW);
            require(!authorization.isMerchantMember(tx, actor, listing.merchantId()),
                    CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
            if (command.approve()) {
                CommandValidation validation = runtime.validation();
                validation.requireSceneEnabled(listing.scene());
                validation.requireSellerTypeAllowed(tx.get(Merchant.class, listing.merchantId()).sellerType());
                validateListingTargetInGuard(tx, listing);
            }
        }, tx -> {
            // 1. 按库存 -> 挂牌 -> 内容聚合顺序加锁，校验商家经营态与内容版本防 TOCTOU
            var listingPeek = tx.get(Listing.class, command.listingId());
            var stock = tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
            var listing = tx.getForUpdate(Listing.class, command.listingId());
            var merchant = tx.get(Merchant.class, listing.merchantId());
            require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
            if (command.approve()) {
                runtime.validation().requireSceneEnabled(listing.scene());
                runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
            }
            boolean clearanceScene = listing.sceneEnum() == MarketScene.CLEARANCE;
            Aggregate content = clearanceScene
                    ? tx.getForUpdate(ClearanceLot.class, listing.targetId())
                    : tx.getForUpdate(WholesaleOffer.class, listing.targetId());
            long current = content.version();
            require(current == command.expectedContentVersion(), CatalogErrorCode.CONTENT_VERSION_CONFLICT);
            // 2. 审核通过时复核类目、有效期、供应商与历史清仓成色复核状态并落库
            if (command.approve()) {
                validateApprovedContent(tx, merchant, listing, content);
            }
            var next = listing.review(command.approve(), command.reason(), current, runtime.now());
            if (command.approve()) {
                approvePendingLegacyConditionIfNeeded(tx, actor, stock, listing, next, command.reason());
            }
            tx.save(next, listing.version());
            eventJournal.recordReview(
                    tx,
                    actor,
                    listing.merchantId(),
                    listing.scene() + "_LISTING",
                    listing.id(),
                    current,
                    command.approve() ? "APPROVED" : "REJECTED",
                    command.reason(),
                    content);
            eventJournal.emit(tx, actor,
                    command.approve() ? OutboxEventType.LISTING_PUBLISHED : OutboxEventType.LISTING_REJECTED, next);
            return next;
        });
    }

    private void validateListingTargetInGuard(ReadRepository tx, Listing listing) {
        if (listing.sceneEnum() == MarketScene.CLEARANCE) {
            var lot = tx.find(ClearanceLot.class, listing.targetId());
            if (lot.isPresent()) {
                runtime.validation().requireCategory(tx, lot.get().category(), MarketScene.CLEARANCE.name());
                validateSupplier(tx, listing.merchantId(), lot.get().fulfillmentMode(), lot.get().supplierId());
            }
            return;
        }
        var offer = tx.find(WholesaleOffer.class, listing.targetId());
        if (offer.isPresent()) {
            runtime.validation().requireCategory(tx, offer.get().category(), MarketScene.WHOLESALE.name());
            validateSupplier(tx, listing.merchantId(), offer.get().fulfillmentMode(), offer.get().supplierId());
        }
    }

    private void validateApprovedContent(
            ReadRepository tx, Merchant merchant, Listing listing, Aggregate content) {
        if (content instanceof ClearanceLot lot) {
            merchant.sell(lot.category());
            runtime.validation().requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
            require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
            validateSupplier(tx, listing.merchantId(), lot.fulfillmentMode(), lot.supplierId());
        } else if (content instanceof WholesaleOffer offer) {
            merchant.sell(offer.category());
            runtime.validation().requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
            validateSupplier(tx, listing.merchantId(), offer.fulfillmentMode(), offer.supplierId());
        }
    }

    private void approvePendingLegacyConditionIfNeeded(
            Repository tx, Actor actor, InventoryItem stock, Listing listing, Listing reviewed, String reason) {
        if (!stock.conditionReviewPending()) {
            return;
        }
        var approvedStock = stock.approveRecoveredCondition();
        tx.save(approvedStock, stock.version());
        eventJournal.recordReview(tx, actor, stock.merchantId(), "InventoryItem", stock.id(),
                approvedStock.version(), "LEGACY_STOCK_CONDITION_APPROVED", reason,
                Map.of("listingId", listing.id(), "listingVersion", reviewed.version(),
                        "countedIdentities", stock.legacyStocktake().units().identities().shelf()));
    }

    public Listing suspendListing(Actor actor, String key, ScalarRequests.ListingSuspend command) {
        return commandKernel.write(actor, CommandId.LISTING_SUSPEND, key, command, Listing.class, tx -> {
            var listing = tx.get(Listing.class, command.listingId());
            String merchantPermission = listing.sceneEnum() == MarketScene.CLEARANCE
                    ? PermissionCatalog.MERCHANT_CLEARANCE_EDIT
                    : PermissionCatalog.MERCHANT_WHOLESALE_EDIT;
            if (!authorization.hasMerchantPermission(tx, actor, listing.merchantId(), merchantPermission)) {
                authorization.platform(tx, actor, PermissionCatalog.PLATFORM_CATALOG_MANAGE);
                require(!authorization.isMerchantMember(tx, actor, listing.merchantId()),
                        CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
            }
        }, tx -> {
            var listingPeek = tx.get(Listing.class, command.listingId());
            tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
            var listing = tx.getForUpdate(Listing.class, command.listingId());
            var next = listing.suspend(command.reason());
            tx.save(next, listing.version());
            eventJournal.emit(tx, actor, OutboxEventType.LISTING_SUSPENDED, next);
            return next;
        });
    }

    public Listing resubmitListing(Actor actor, String key, ScalarRequests.ListingResubmit command) {
        return commandKernel.write(actor, CommandId.LISTING_RESUBMIT, key, command, Listing.class, tx -> {
            var listing = tx.get(Listing.class, command.listingId());
            boolean clearanceScene = listing.sceneEnum() == MarketScene.CLEARANCE;
            var merchant = authorization.merchant(
                    tx,
                    actor,
                    listing.merchantId(),
                    clearanceScene
                            ? PermissionCatalog.MERCHANT_CLEARANCE_EDIT
                            : PermissionCatalog.MERCHANT_WHOLESALE_EDIT);
            runtime.validation().requireSceneEnabled(listing.scene());
            runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
            validateListingTargetInGuard(tx, listing);
        }, tx -> {
            // 1. 按库存 -> 挂牌顺序加锁，校验板块、商家与目标商品可重新送审条件
            var listingPeek = tx.get(Listing.class, command.listingId());
            var stock = tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
            var listing = tx.getForUpdate(Listing.class, command.listingId());
            runtime.validation().requireSceneEnabled(listing.scene());
            var merchant = tx.get(Merchant.class, listing.merchantId());
            require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
            runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
            long version;
            if (listing.sceneEnum() == MarketScene.CLEARANCE) {
                var lot = tx.get(ClearanceLot.class, listing.targetId());
                merchant.sell(lot.category());
                runtime.validation().requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
                require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                require(!lot.isTakeAll() || stock.sold() == 0, CatalogErrorCode.LOT_ALREADY_SOLD);
                validateSupplier(tx, listing.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                version = lot.version();
            } else {
                var offer = tx.get(WholesaleOffer.class, listing.targetId());
                merchant.sell(offer.category());
                runtime.validation().requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
                validateSupplier(tx, listing.merchantId(), offer.fulfillmentMode(), offer.supplierId());
                version = offer.version();
            }
            // 2. 绑定最新内容版本并重新进入待审核态
            var next = listing.resubmit(version);
            tx.save(next, listing.version());
            eventJournal.emit(tx, actor, OutboxEventType.LISTING_RESUBMITTED, next);
            return next;
        });
    }

    public WholesaleOffer reprice(Actor actor, String key, Commands.Reprice command) {
        return wholesaleFlow.reprice(actor, key, command);
    }

    public ClearanceLot reviseClearance(Actor actor, String key, Commands.ClearanceRevise command) {
        return clearanceFlow.reviseClearance(actor, key, command);
    }

    public WholesaleOffer reviseWholesale(Actor actor, String key, Commands.WholesaleRevise command) {
        return wholesaleFlow.reviseWholesale(actor, key, command);
    }

    static void requireEditableTarget(Repository tx, Listing listing, Aggregate target, MarketScene scene) {
        require(listing.targetId().equals(target.id()) && listing.sceneEnum() == scene
                && listing.merchantId().equals(target.merchantId()), CatalogErrorCode.CONTENT_VERSION_CONFLICT);
        // A missing projection row must not hide a published alias from a content edit.
        String cursor = null;
        while (true) {
            var page = tx.query(Listing.class,
                    new Repository.Query(null, target.merchantId(), ListingState.PUBLISHED.name(), cursor, 100));
            for (var other : page) {
                require(other.id().equals(listing.id()) || other.sceneEnum() != scene
                        || !other.targetId().equals(target.id()), CommonErrorCode.SUSPEND_BEFORE_REVISION);
            }
            if (page.size() < 100)
                return;
            cursor = page.get(page.size() - 1).id();
        }
    }

    record RevisedFulfillment(
            FulfillmentMode mode,
            String supplierId,
            String supplierSkuCode,
            Long supplierCostCents) {}

    static RevisedFulfillment resolveAndValidateRevisedFulfillment(
            ReadRepository tx,
            String merchantId,
            FulfillmentMode existingMode,
            String existingSupplierId,
            String existingSupplierSkuCode,
            Long existingSupplierCostCents,
            FulfillmentMode requestedMode,
            String requestedSupplierId,
            String requestedSupplierSkuCode,
            Long requestedSupplierCostCents) {
        FulfillmentMode resolvedMode = requestedMode == null ? existingMode : requestedMode;
        String resolvedSupplier = requestedSupplierId == null
                ? (resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE ? "" : existingSupplierId)
                : requestedSupplierId.strip();
        String resolvedSku = resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE
                ? (requestedSupplierSkuCode == null ? "" : requestedSupplierSkuCode.strip())
                : (requestedSupplierSkuCode == null ? existingSupplierSkuCode : requestedSupplierSkuCode.strip());
        Long resolvedCost = resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE
                ? requestedSupplierCostCents
                : (requestedSupplierCostCents == null ? existingSupplierCostCents : requestedSupplierCostCents);
        validateSupplier(tx, merchantId, resolvedMode, resolvedSupplier);
        return new RevisedFulfillment(resolvedMode, resolvedSupplier, resolvedSku, resolvedCost);
    }

    static void saveInitialPendingListing(
            Repository tx, String targetId, String merchantId, MarketScene scene, long contentVersion) {
        tx.save(
                new Listing(
                        targetId,
                        0,
                        merchantId,
                        scene.name(),
                        targetId,
                        contentVersion,
                        ListingState.PENDING_REVIEW.name(),
                        "",
                        null,
                        targetId),
                -1);
    }

    static void savePendingReviewListing(Repository tx, Listing listing, long nextContentVersion, String reviewNote) {
        tx.save(
                new Listing(
                        listing.id(),
                        listing.version() + 1,
                        listing.merchantId(),
                        listing.scene(),
                        listing.targetId(),
                        nextContentVersion,
                        ListingState.PENDING_REVIEW.name(),
                        reviewNote,
                        null,
                        listing.stockId()),
                listing.version());
    }

    static void validateSupplier(ReadRepository tx, String merchantId, FulfillmentMode fulfillmentMode,
            String supplierId) {
        FulfillmentMode mode = fulfillmentMode == null ? FulfillmentMode.COMPANY_WAREHOUSE : fulfillmentMode;
        if (mode == FulfillmentMode.SUPPLIER_DROPSHIP) {
            String sid = Checks.text(supplierId, "SUPPLIER_ID", 80);
            var supplier = tx.find(Supplier.class, sid)
                    .orElseThrow(() -> new BusinessException(MerchantErrorCode.SUPPLIER_NOT_FOUND));
            require(supplier.merchantId().equals(merchantId), MerchantErrorCode.SUPPLIER_MERCHANT_MISMATCH);
            require(supplier.active(), MerchantErrorCode.SUPPLIER_NOT_ACTIVE);
        }
    }
}
