package com.yifulu.market.cases;

import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.Locale;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** 批发混批规则、批发 Offer 创建、调价与内容修订子流程（由 ListingLifecycleCases 编排委托）。 */
final class WholesaleListingFlow {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    WholesaleListingFlow(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    MixedBatchPolicy mixed(Actor actor, String key, ScalarRequests.MixedCreate command) {
        return commandKernel.write(
                actor,
                CommandId.WHOLESALE_MIXED,
                key,
                command,
                MixedBatchPolicy.class,
                tx -> {
                    Merchant merchant = authorization.merchant(tx, actor, command.merchantId(),
                            PermissionCatalog.MERCHANT_WHOLESALE_CREATE);
                    CommandValidation validation = runtime.validation();
                    validation.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    runtime.validation().requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var merchant = tx.get(Merchant.class, command.merchantId());
                    require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    var policy = new MixedBatchPolicy(
                            runtime.id("mix"),
                            0,
                            command.merchantId(),
                            command.thresholdType(),
                            command.minimum(),
                            command.waiveSkuMinimum(),
                            command.quantityUnit(),
                            true);
                    tx.save(policy, -1);
                    eventJournal.emit(tx, actor, OutboxEventType.MIXED_BATCH_POLICY_CREATED, policy);
                    return policy;
                });
    }

    WholesaleOffer wholesale(Actor actor, String key, Commands.WholesaleCreate command) {
        return commandKernel.write(
                actor,
                CommandId.WHOLESALE_CREATE,
                key,
                command,
                WholesaleOffer.class,
                tx -> {
                    Merchant merchant = authorization.merchant(tx, actor, command.merchantId(),
                            PermissionCatalog.MERCHANT_WHOLESALE_CREATE);
                    CommandValidation validation = runtime.validation();
                    validation.requireSceneEnabled(MarketScene.WHOLESALE.name());
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    // 1. 校验批发板块、商家资质、类目、混批规则、库存与代发供应商
                    runtime.validation().requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
                    merchant.sell(command.category());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, command.category(), MarketScene.WHOLESALE.name());
                    if (command.mixedGroupId() != null && !command.mixedGroupId().isBlank()) {
                        var policy = tx.get(MixedBatchPolicy.class, command.mixedGroupId());
                        require(policy.merchantId().equals(command.merchantId()),
                                WholesaleErrorCode.MIXED_GROUP_MISMATCH);
                        if (policy.thresholdTypeEnum().isQuantity()) {
                            require(policy.quantityUnit().equals(command.unit()),
                                    WholesaleErrorCode.MIXED_UNIT_MISMATCH);
                        }
                    }
                    require(command.stock() >= 0 && command.stock() <= 1_000_000, TradeErrorCode.INVALID_STOCK);
                    runtime.validation().productImages(tx, actor, command.images());
                    ListingLifecycleCases.validateSupplier(
                            tx, command.merchantId(), command.fulfillmentMode(), command.supplierId());
                    // 2. 构造批发 Offer、独占店内 SKU 编码并初始化库存与待审核挂牌
                    var offer = new WholesaleOffer(
                            runtime.id("off"),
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
                            runtime.security().hash(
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
                    eventJournal.emit(tx, actor, OutboxEventType.WHOLESALE_OFFER_SUBMITTED, offer);
                    return offer;
                });
    }

    WholesaleOffer reprice(Actor actor, String key, Commands.Reprice command) {
        return commandKernel.write(
                actor,
                CommandId.WHOLESALE_REPRICE,
                key,
                command,
                WholesaleOffer.class,
                tx -> {
                    var offer = tx.get(WholesaleOffer.class, command.offerId());
                    var merchant = authorization.merchant(tx, actor, offer.merchantId(),
                            PermissionCatalog.MERCHANT_WHOLESALE_EDIT);
                    runtime.validation().requireSceneEnabled(MarketScene.WHOLESALE.name());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
                    ListingLifecycleCases.validateSupplier(
                            tx, offer.merchantId(), offer.fulfillmentMode(), offer.supplierId());
                },
                tx -> {
                    runtime.validation().requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var listingPeek = tx.get(Listing.class, command.offerId());
                    tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
                    var listing = tx.getForUpdate(Listing.class, command.offerId());
                    var old = tx.getForUpdate(WholesaleOffer.class, command.offerId());
                    ListingLifecycleCases.requireEditableTarget(tx, listing, old, MarketScene.WHOLESALE);
                    require(old.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    merchant.sell(old.category());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, old.category(), MarketScene.WHOLESALE.name());
                    ListingLifecycleCases.validateSupplier(
                            tx, old.merchantId(), old.fulfillmentMode(), old.supplierId());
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
                    eventJournal.emit(tx, actor, OutboxEventType.WHOLESALE_OFFER_CHANGED, next);
                    return next;
                });
    }

    WholesaleOffer reviseWholesale(Actor actor, String key, Commands.WholesaleRevise command) {
        return commandKernel.write(
                actor,
                CommandId.WHOLESALE_REVISE,
                key,
                command,
                WholesaleOffer.class,
                tx -> {
                    var offer = tx.get(WholesaleOffer.class, command.offerId());
                    var merchant = authorization.merchant(tx, actor, offer.merchantId(),
                            PermissionCatalog.MERCHANT_WHOLESALE_EDIT);
                    runtime.validation().requireSceneEnabled(MarketScene.WHOLESALE.name());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
                },
                tx -> {
                    // 1. 按库存 -> 挂牌 -> 批发 Offer 顺序加锁，校验版本与未上架状态
                    runtime.validation().requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var listingPeek = tx.get(Listing.class, command.offerId());
                    tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
                    var listing = tx.getForUpdate(Listing.class, command.offerId());
                    var old = tx.getForUpdate(WholesaleOffer.class, command.offerId());
                    ListingLifecycleCases.requireEditableTarget(tx, listing, old, MarketScene.WHOLESALE);
                    require(old.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    merchant.sell(old.category());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, old.category(), MarketScene.WHOLESALE.name());
                    require(!listing.isPublished(), CommonErrorCode.SUSPEND_BEFORE_REVISION);
                    runtime.validation().productImages(tx, actor, command.images());
                    // 2. 校验代发供应商并落库新版内容，同时重置挂牌为待审核
                    FulfillmentMode resolvedMode = command.fulfillmentMode() == null
                            ? old.fulfillmentMode()
                            : command.fulfillmentMode();
                    String resolvedSupplier = command.supplierId() == null
                            ? (resolvedMode == FulfillmentMode.COMPANY_WAREHOUSE ? "" : old.supplierId())
                            : command.supplierId().strip();
                    ListingLifecycleCases.validateSupplier(tx, old.merchantId(), resolvedMode, resolvedSupplier);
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
                    eventJournal.emit(tx, actor, OutboxEventType.WHOLESALE_OFFER_CHANGED, next);
                    return next;
                });
    }
}
