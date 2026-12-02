package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓批次、批发 Offer、审核/下架和内容修订。 */
public final class ListingLifecycleCases {
    private final CaseSupport caseSupport;

    public ListingLifecycleCases(CaseSupport support) {
        this.caseSupport = support;
    }

    public ClearanceLot clearance(Actor actor, String key, Commands.ClearanceCreate command) {
        return caseSupport.write(
                actor,
                "CreateClearanceLot",
                key,
                command,
                ClearanceLot.class,
                tx -> {
                    var merchant = caseSupport.merchant(tx, actor, command.merchantId(), "merchant.clearance.create");
                    caseSupport.requireSceneEnabled(MarketScene.CLEARANCE.name());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    // 1. 校验清仓板块、商家经营资质、类目、有效期、实拍图与代发供应商
                    caseSupport.requireSceneEnabled(MarketScene.CLEARANCE.name());
                    var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
                    merchant.sell(command.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, command.category(), MarketScene.CLEARANCE.name());
                    require(caseSupport.now().isBefore(command.expiresAt()), "LISTING_EXPIRED");
                    caseSupport.validation.productImages(tx, actor, command.disclosure().images());
                    validateSupplier(tx, command.merchantId(), command.fulfillmentMode(), command.supplierId());
                    // 2. 构造清仓批次、独占物理资产并初始化库存与待审核挂牌
                    var lot = new ClearanceLot(
                            caseSupport.id("lot"),
                            0,
                            command.merchantId(),
                            command.title(),
                            command.category(),
                            command.saleMode(),
                            command.assets(),
                            command.priceCents(),
                            command.negotiable(),
                            command.disclosure(),
                            command.deliveryMethods(),
                            command.deliveryFeeCents(),
                            command.expiresAt(),
                            command.fulfillmentMode(),
                            command.supplierId(),
                            command.supplierSkuCode(),
                            command.supplierCostCents());
                    for (var asset : lot.assets()) {
                        tx.claim(
                                "physicalAsset",
                                caseSupport.security.hash(
                                        command.merchantId() + ":" + asset.assetRef().strip().toUpperCase(Locale.ROOT)),
                                lot.id());
                    }
                    tx.save(lot, -1);
                    tx.save(
                            new InventoryItem(lot.id(), 0, lot.merchantId(), lot.sellableUnits(), 0, 0, false),
                            -1);
                    tx.save(
                            new Listing(
                                    lot.id(),
                                    0,
                                    lot.merchantId(),
                                    MarketScene.CLEARANCE.name(),
                                    lot.id(),
                                    lot.version(),
                                    ListingState.PENDING_REVIEW.name(),
                                    "",
                                    null,
                                    lot.id()),
                            -1);
                    caseSupport.emit(tx, actor, "ClearanceListingSubmitted", lot);
                    return lot;
                });
    }

    public MixedBatchPolicy mixed(Actor actor, String key, ScalarRequests.MixedCreate command) {
        return caseSupport.write(
                actor,
                "CreateMixedBatchPolicy",
                key,
                command,
                MixedBatchPolicy.class,
                tx -> {
                    var merchant = caseSupport.merchant(tx, actor, command.merchantId(), "merchant.wholesale.create");
                    caseSupport.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    caseSupport.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(merchant.isActive(), "MERCHANT_NOT_ACTIVE");
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    var policy = new MixedBatchPolicy(
                            caseSupport.id("mix"),
                            0,
                            command.merchantId(),
                            command.thresholdType(),
                            command.minimum(),
                            command.waiveSkuMinimum(),
                            command.quantityUnit(),
                            true);
                    tx.save(policy, -1);
                    caseSupport.emit(tx, actor, "MixedBatchPolicyCreated", policy);
                    return policy;
                });
    }

    public WholesaleOffer wholesale(Actor actor, String key, Commands.WholesaleCreate command) {
        return caseSupport.write(
                actor,
                "CreateWholesaleOffer",
                key,
                command,
                WholesaleOffer.class,
                tx -> {
                    var merchant = caseSupport.merchant(tx, actor, command.merchantId(), "merchant.wholesale.create");
                    caseSupport.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    // 1. 校验批发板块、商家资质、类目、混批规则、库存与代发供应商
                    caseSupport.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
                    merchant.sell(command.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, command.category(), MarketScene.WHOLESALE.name());
                    if (command.mixedGroupId() != null && !command.mixedGroupId().isBlank()) {
                        var policy = tx.get(MixedBatchPolicy.class, command.mixedGroupId());
                        require(policy.merchantId().equals(command.merchantId()), "MIXED_GROUP_MISMATCH");
                        if (policy.thresholdType().equals("QUANTITY")) {
                            require(policy.quantityUnit().equals(command.unit()), "MIXED_UNIT_MISMATCH");
                        }
                    }
                    require(command.stock() >= 0 && command.stock() <= 1_000_000, "INVALID_STOCK");
                    caseSupport.validation.productImages(tx, actor, command.images());
                    validateSupplier(tx, command.merchantId(), command.fulfillmentMode(), command.supplierId());
                    // 2. 构造批发 Offer、独占店内 SKU 编码并初始化库存与待审核挂牌
                    var offer = new WholesaleOffer(
                            caseSupport.id("off"),
                            0,
                            command.merchantId(),
                            command.spuId(),
                            command.skuCode(),
                            command.title(),
                            command.category(),
                            command.unit(),
                            command.minOrderQty(),
                            command.purchaseStep(),
                            command.tiers(),
                            command.mixedGroupId(),
                            command.deliveryMethods(),
                            command.deliveryFeeCents(),
                            command.description(),
                            command.images(),
                            command.specs(),
                            command.fulfillmentMode(),
                            command.supplierId(),
                            command.supplierSkuCode(),
                            command.supplierCostCents());
                    tx.claim(
                            "merchantSku",
                            caseSupport.security.hash(
                                    offer.merchantId() + ":" + offer.skuCode().strip().toUpperCase(Locale.ROOT)),
                            offer.id());
                    tx.save(offer, -1);
                    tx.save(
                            new InventoryItem(
                                    offer.id(),
                                    0,
                                    offer.merchantId(),
                                    command.stock(),
                                    0,
                                    0,
                                    true),
                            -1);
                    tx.save(
                            new Listing(
                                    offer.id(),
                                    0,
                                    offer.merchantId(),
                                    MarketScene.WHOLESALE.name(),
                                    offer.id(),
                                    offer.version(),
                                    ListingState.PENDING_REVIEW.name(),
                                    "",
                                    null,
                                    offer.id()),
                            -1);
                    caseSupport.emit(tx, actor, "WholesaleOfferSubmitted", offer);
                    return offer;
                });
    }

    public Listing reviewListing(Actor actor, String key, ScalarRequests.ListingReview command) {
        return caseSupport.write(actor, "ReviewListing", key, command, Listing.class, tx -> {
            caseSupport.platformAny(tx, actor, Set.of("platform.clearance.review", "platform.wholesale.review"));
            var listing = tx.get(Listing.class, command.listingId());
            boolean clearanceScene = listing.sceneEnum() == MarketScene.CLEARANCE;
            caseSupport.platform(
                    tx,
                    actor,
                    clearanceScene
                            ? "platform.clearance.review"
                            : "platform.wholesale.review");
            require(!caseSupport.isMerchantMember(tx, actor, listing.merchantId()), "SELF_APPROVAL_FORBIDDEN");
            if (command.approve()) {
                caseSupport.requireSceneEnabled(listing.scene());
                caseSupport.requireSellerTypeAllowed(tx.get(Merchant.class, listing.merchantId()).sellerType());
                if (clearanceScene) {
                    var lot = tx.find(ClearanceLot.class, listing.targetId());
                    if (lot.isPresent()) {
                        caseSupport.requireCategory(tx, lot.get().category(), MarketScene.CLEARANCE.name());
                        validateSupplier(tx, listing.merchantId(), lot.get().fulfillmentMode(), lot.get().supplierId());
                    }
                } else {
                    var offer = tx.find(WholesaleOffer.class, listing.targetId());
                    if (offer.isPresent()) {
                        caseSupport.requireCategory(tx, offer.get().category(), MarketScene.WHOLESALE.name());
                        validateSupplier(tx, listing.merchantId(), offer.get().fulfillmentMode(),
                                offer.get().supplierId());
                    }
                }
            }
        }, tx -> {
            // 1. 按库存 -> 挂牌 -> 内容聚合顺序加锁，校验商家经营态与内容版本防 TOCTOU
            var listingPeek = tx.get(Listing.class, command.listingId());
            var stock = tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
            var listing = tx.getForUpdate(Listing.class, command.listingId());
            var merchant = tx.get(Merchant.class, listing.merchantId());
            require(merchant.isActive(), "MERCHANT_NOT_ACTIVE");
            if (command.approve()) {
                caseSupport.requireSceneEnabled(listing.scene());
                caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            }
            boolean clearanceScene = listing.sceneEnum() == MarketScene.CLEARANCE;
            Object content = clearanceScene
                    ? tx.getForUpdate(ClearanceLot.class, listing.targetId())
                    : tx.getForUpdate(WholesaleOffer.class, listing.targetId());
            long current = ((Aggregate) content).version();
            require(current == command.expectedContentVersion(), "CONTENT_VERSION_CONFLICT");
            // 2. 审核通过时复核类目、有效期、供应商与历史清仓成色复核状态并落库
            if (command.approve()) {
                if (clearanceScene) {
                    var lot = (ClearanceLot) content;
                    merchant.sell(lot.category());
                    caseSupport.requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
                    require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                    validateSupplier(tx, listing.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                } else {
                    var offer = (WholesaleOffer) content;
                    merchant.sell(offer.category());
                    caseSupport.requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
                    validateSupplier(tx, listing.merchantId(), offer.fulfillmentMode(), offer.supplierId());
                }
            }
            var next = listing.review(command.approve(), command.reason(), current, caseSupport.now());
            if (command.approve() && stock.conditionReviewPending()) {
                var approvedStock = stock.approveRecoveredCondition();
                tx.save(approvedStock, stock.version());
                caseSupport.recordReview(tx, actor, stock.merchantId(), "InventoryItem", stock.id(),
                        approvedStock.version(), "LEGACY_STOCK_CONDITION_APPROVED", command.reason(),
                        Map.of("listingId", listing.id(), "listingVersion", next.version(),
                                "countedIdentities", stock.legacyStocktake().units().identities().shelf()));
            }
            tx.save(next, listing.version());
            caseSupport.recordReview(
                    tx,
                    actor,
                    listing.merchantId(),
                    listing.scene() + "_LISTING",
                    listing.id(),
                    current,
                    command.approve() ? "APPROVED" : "REJECTED",
                    command.reason(),
                    content);
            caseSupport.emit(tx, actor, command.approve() ? "ListingPublished" : "ListingRejected", next);
            return next;
        });
    }

    public Listing suspendListing(Actor actor, String key, ScalarRequests.ListingSuspend command) {
        return caseSupport.write(actor, "SuspendListing", key, command, Listing.class, tx -> {
            var listing = tx.get(Listing.class, command.listingId());
            String merchantPermission = listing.sceneEnum() == MarketScene.CLEARANCE
                    ? "merchant.clearance.edit"
                    : "merchant.wholesale.edit";
            if (!caseSupport.hasMerchantPermission(tx, actor, listing.merchantId(), merchantPermission)) {
                caseSupport.platform(tx, actor, "platform.catalog.manage");
                require(!caseSupport.isMerchantMember(tx, actor, listing.merchantId()), "SELF_APPROVAL_FORBIDDEN");
            }
        }, tx -> {
            var listingPeek = tx.get(Listing.class, command.listingId());
            tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
            var listing = tx.getForUpdate(Listing.class, command.listingId());
            var next = listing.suspend(command.reason());
            tx.save(next, listing.version());
            caseSupport.emit(tx, actor, "ListingSuspended", next);
            return next;
        });
    }

    public Listing resubmitListing(Actor actor, String key, ScalarRequests.ListingResubmit command) {
        return caseSupport.write(actor, "ResubmitListing", key, command, Listing.class, tx -> {
            var listing = tx.get(Listing.class, command.listingId());
            boolean clearanceScene = listing.sceneEnum() == MarketScene.CLEARANCE;
            var merchant = caseSupport.merchant(
                    tx,
                    actor,
                    listing.merchantId(),
                    clearanceScene ? "merchant.clearance.edit" : "merchant.wholesale.edit");
            caseSupport.requireSceneEnabled(listing.scene());
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            if (clearanceScene) {
                var lot = tx.find(ClearanceLot.class, listing.targetId());
                if (lot.isPresent()) {
                    caseSupport.requireCategory(tx, lot.get().category(), MarketScene.CLEARANCE.name());
                    validateSupplier(tx, listing.merchantId(), lot.get().fulfillmentMode(), lot.get().supplierId());
                }
            } else {
                var offer = tx.find(WholesaleOffer.class, listing.targetId());
                if (offer.isPresent()) {
                    caseSupport.requireCategory(tx, offer.get().category(), MarketScene.WHOLESALE.name());
                    validateSupplier(tx, listing.merchantId(), offer.get().fulfillmentMode(), offer.get().supplierId());
                }
            }
        }, tx -> {
            // 1. 按库存 -> 挂牌顺序加锁，校验板块、商家与目标商品可重新送审条件
            var listingPeek = tx.get(Listing.class, command.listingId());
            var stock = tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
            var listing = tx.getForUpdate(Listing.class, command.listingId());
            caseSupport.requireSceneEnabled(listing.scene());
            var merchant = tx.get(Merchant.class, listing.merchantId());
            require(merchant.isActive(), "MERCHANT_NOT_ACTIVE");
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            long version;
            if (listing.sceneEnum() == MarketScene.CLEARANCE) {
                var lot = tx.get(ClearanceLot.class, listing.targetId());
                merchant.sell(lot.category());
                caseSupport.requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
                require(caseSupport.now().isBefore(lot.expiresAt()), "LISTING_EXPIRED");
                require(!lot.isTakeAll() || stock.sold() == 0, "LOT_ALREADY_SOLD");
                validateSupplier(tx, listing.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                version = lot.version();
            } else {
                var offer = tx.get(WholesaleOffer.class, listing.targetId());
                merchant.sell(offer.category());
                caseSupport.requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
                validateSupplier(tx, listing.merchantId(), offer.fulfillmentMode(), offer.supplierId());
                version = offer.version();
            }
            // 2. 绑定最新内容版本并重新进入待审核态
            var next = listing.resubmit(version);
            tx.save(next, listing.version());
            caseSupport.emit(tx, actor, "ListingResubmitted", next);
            return next;
        });
    }

    public WholesaleOffer reprice(Actor actor, String key, Commands.Reprice command) {
        return caseSupport.write(
                actor,
                "RepriceWholesaleOffer",
                key,
                command,
                WholesaleOffer.class,
                tx -> {
                    var offer = tx.get(WholesaleOffer.class, command.offerId());
                    var merchant = caseSupport.merchant(tx, actor, offer.merchantId(), "merchant.wholesale.edit");
                    caseSupport.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
                    validateSupplier(tx, offer.merchantId(), offer.fulfillmentMode(), offer.supplierId());
                },
                tx -> {
                    caseSupport.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var listingPeek = tx.get(Listing.class, command.offerId());
                    tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
                    var listing = tx.getForUpdate(Listing.class, command.offerId());
                    var old = tx.getForUpdate(WholesaleOffer.class, command.offerId());
                    requireEditableTarget(tx, listing, old, MarketScene.WHOLESALE);
                    require(old.version() == command.expectedVersion(), "VERSION_CONFLICT");
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    merchant.sell(old.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, old.category(), MarketScene.WHOLESALE.name());
                    validateSupplier(tx, old.merchantId(), old.fulfillmentMode(), old.supplierId());
                    var next = old.reprice(command.minOrderQty(), command.purchaseStep(), command.tiers());
                    tx.save(next, old.version());
                    tx.save(
                            new Listing(
                                    listing.id(),
                                    listing.version() + 1,
                                    listing.merchantId(),
                                    listing.scene(),
                                    listing.targetId(),
                                    next.version(),
                                    ListingState.PENDING_REVIEW.name(),
                                    "价规变更重新审核",
                                    null,
                                    listing.stockId()),
                            listing.version());
                    caseSupport.emit(tx, actor, "WholesaleOfferChanged", next);
                    return next;
                });
    }

    public ClearanceLot reviseClearance(Actor actor, String key, Commands.ClearanceRevise command) {
        return caseSupport.write(
                actor,
                "ReviseClearance",
                key,
                command,
                ClearanceLot.class,
                tx -> {
                    var lot = tx.get(ClearanceLot.class, command.lotId());
                    var merchant = caseSupport.merchant(tx, actor, lot.merchantId(), "merchant.clearance.edit");
                    caseSupport.requireSceneEnabled(MarketScene.CLEARANCE.name());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
                },
                tx -> {
                    // 1. 按库存 -> 挂牌 -> 清仓批次顺序加锁，校验版本、已下架、无预占且整批未售出
                    caseSupport.requireSceneEnabled(MarketScene.CLEARANCE.name());
                    var listingPeek = tx.get(Listing.class, command.lotId());
                    var stock = tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
                    var listing = tx.getForUpdate(Listing.class, command.lotId());
                    var old = tx.getForUpdate(ClearanceLot.class, command.lotId());
                    requireEditableTarget(tx, listing, old, MarketScene.CLEARANCE);
                    require(old.version() == command.expectedVersion(), "VERSION_CONFLICT");
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    merchant.sell(old.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, old.category(), MarketScene.CLEARANCE.name());
                    require(!listing.isPublished(), "SUSPEND_BEFORE_REVISION");
                    require(stock.reserved() == 0, "RESERVED_LOT_CANNOT_CHANGE");
                    require(!old.isTakeAll() || stock.sold() == 0, "LOT_ALREADY_SOLD");
                    require(command.expiresAt().isAfter(caseSupport.now()), "LISTING_EXPIRED");
                    caseSupport.validation.productImages(tx, actor, command.disclosure().images());
                    // 2. 解析履约归属与代发供应商，落库新版批次并重置挂牌为待审核
                    FulfillmentMode resolvedMode = command.fulfillmentMode() == null
                            ? old.fulfillmentMode()
                            : command.fulfillmentMode();
                    String resolvedSupplier = command.supplierId() == null
                            ? (resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE ? "" : old.supplierId())
                            : command.supplierId().strip();
                    String resolvedSku = resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE
                            ? (command.supplierSkuCode() == null ? "" : command.supplierSkuCode().strip())
                            : (command.supplierSkuCode() == null
                                    ? old.supplierSkuCode()
                                    : command.supplierSkuCode().strip());
                    Long resolvedCost = resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE
                            ? command.supplierCostCents()
                            : (command.supplierCostCents() == null
                                    ? old.supplierCostCents()
                                    : command.supplierCostCents());
                    validateSupplier(tx, old.merchantId(), resolvedMode, resolvedSupplier);
                    var next = new ClearanceLot(
                            old.id(),
                            old.version() + 1,
                            old.merchantId(),
                            command.title(),
                            old.category(),
                            old.saleMode(),
                            old.assets(),
                            command.priceCents(),
                            command.negotiable(),
                            command.disclosure(),
                            command.deliveryMethods(),
                            command.deliveryFeeCents(),
                            command.expiresAt(),
                            resolvedMode,
                            resolvedSupplier,
                            resolvedSku,
                            resolvedCost);
                    tx.save(next, old.version());
                    tx.save(
                            new Listing(
                                    listing.id(),
                                    listing.version() + 1,
                                    listing.merchantId(),
                                    listing.scene(),
                                    listing.targetId(),
                                    next.version(),
                                    ListingState.PENDING_REVIEW.name(),
                                    "修订披露和价格，须重新审核",
                                    null,
                                    listing.stockId()),
                            listing.version());
                    caseSupport.emit(tx, actor, "ClearanceListingRevised", next);
                    return next;
                });
    }

    public WholesaleOffer reviseWholesale(Actor actor, String key, Commands.WholesaleRevise command) {
        return caseSupport.write(
                actor,
                "ReviseWholesale",
                key,
                command,
                WholesaleOffer.class,
                tx -> {
                    var offer = tx.get(WholesaleOffer.class, command.offerId());
                    var merchant = caseSupport.merchant(tx, actor, offer.merchantId(), "merchant.wholesale.edit");
                    caseSupport.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
                },
                tx -> {
                    // 1. 按库存 -> 挂牌 -> 批发 Offer 顺序加锁，校验版本与未上架状态
                    caseSupport.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var listingPeek = tx.get(Listing.class, command.offerId());
                    tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
                    var listing = tx.getForUpdate(Listing.class, command.offerId());
                    var old = tx.getForUpdate(WholesaleOffer.class, command.offerId());
                    requireEditableTarget(tx, listing, old, MarketScene.WHOLESALE);
                    require(old.version() == command.expectedVersion(), "VERSION_CONFLICT");
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    merchant.sell(old.category());
                    caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                    caseSupport.requireCategory(tx, old.category(), MarketScene.WHOLESALE.name());
                    require(!listing.isPublished(), "SUSPEND_BEFORE_REVISION");
                    caseSupport.validation.productImages(tx, actor, command.images());
                    // 2. 校验代发供应商并落库新版内容，同时重置挂牌为待审核
                    FulfillmentMode resolvedMode = command.fulfillmentMode() == null
                            ? old.fulfillmentMode()
                            : command.fulfillmentMode();
                    String resolvedSupplier = command.supplierId() == null
                            ? (resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE ? "" : old.supplierId())
                            : command.supplierId().strip();
                    validateSupplier(tx, old.merchantId(), resolvedMode, resolvedSupplier);
                    var next = old.revise(
                            command.title(),
                            command.description(),
                            command.images(),
                            command.deliveryMethods(),
                            command.deliveryFeeCents(),
                            command.specs(),
                            command.fulfillmentMode(),
                            command.supplierId(),
                            command.supplierSkuCode(),
                            command.supplierCostCents());
                    tx.save(next, old.version());
                    tx.save(
                            new Listing(
                                    listing.id(),
                                    listing.version() + 1,
                                    listing.merchantId(),
                                    listing.scene(),
                                    listing.targetId(),
                                    next.version(),
                                    ListingState.PENDING_REVIEW.name(),
                                    "修订内容，须重新审核",
                                    null,
                                    listing.stockId()),
                            listing.version());
                    caseSupport.emit(tx, actor, "WholesaleOfferChanged", next);
                    return next;
                });
    }

    private static void requireEditableTarget(Repository tx, Listing listing, Aggregate target, MarketScene scene) {
        require(listing.targetId().equals(target.id()) && listing.sceneEnum() == scene
                && listing.merchantId().equals(target.merchantId()), "CONTENT_VERSION_CONFLICT");
        // A missing projection row must not hide a published alias from a content edit.
        String cursor = null;
        while (true) {
            var page = tx.query(Listing.class,
                    new Repository.Query(null, target.merchantId(), ListingState.PUBLISHED.name(), cursor, 100));
            for (var other : page) {
                require(other.id().equals(listing.id()) || other.sceneEnum() != scene
                        || !other.targetId().equals(target.id()), "SUSPEND_BEFORE_REVISION");
            }
            if (page.size() < 100)
                return;
            cursor = page.get(page.size() - 1).id();
        }
    }

    private void validateSupplier(ReadRepository tx, String merchantId, FulfillmentMode fulfillmentMode,
            String supplierId) {
        FulfillmentMode mode = fulfillmentMode == null ? FulfillmentMode.COMPANY_WAREHOUSE : fulfillmentMode;
        if (mode == FulfillmentMode.SUPPLIER_DROPSHIP) {
            String sid = Checks.text(supplierId, "SUPPLIER_ID", 80);
            var supplier = tx.find(Supplier.class, sid)
                    .orElseThrow(() -> new BusinessException("SUPPLIER_NOT_FOUND"));
            require(supplier.merchantId().equals(merchantId), "SUPPLIER_MERCHANT_MISMATCH");
            require(supplier.active(), "SUPPLIER_NOT_ACTIVE");
        }
    }
}
