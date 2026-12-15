package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.catalog.model.valobj.PackagingRule;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.wholesale.model.valobj.SamplePolicy;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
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

    MixedBatchPolicy mixed(Actor actor, String key, MixedCreateRequestDTO command) {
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
                    Merchant merchant = validateWholesaleCreate(tx, actor, command);
                    boolean autoPublish = Boolean.TRUE.equals(command.publishImmediately()) && merchant.selfOperated();
                    // 2. 构造批发 Offer、独占店内 SKU 编码并初始化库存与挂牌（自营直通时直接 PUBLISHED）
                    PackagingRule packagingRule = PackagingRule.resolve(
                            command.unit(), command.baseUnit(), command.unitsPerPackage());
                    SamplePolicy samplePolicy = SamplePolicy.resolveCreate(
                            command.sampleUnitPriceCents(), command.maxSampleQty());
                    String offerId = runtime.id("off");
                    var offer = new WholesaleOffer(
                            offerId,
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
                            command.supplierCostCents(),
                            autoPublish ? ListingState.PUBLISHED.name() : ListingState.PENDING_REVIEW.name(),
                            autoPublish ? "自营上架直通生效" : "",
                            autoPublish ? runtime.now() : null,
                            offerId,
                            packagingRule,
                            samplePolicy);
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
                    tx.save(offer, -1);
                    eventJournal.emit(tx, actor, OutboxEventType.WHOLESALE_OFFER_SUBMITTED, offer);
                    if (autoPublish) {
                        eventJournal.emit(tx, actor, OutboxEventType.LISTING_PUBLISHED, offer.toListing());
                    }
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
                    var offerPeek = tx.get(WholesaleOffer.class, command.offerId());
                    tx.getForUpdate(InventoryItem.class, offerPeek.stockId());
                    var old = tx.getForUpdate(WholesaleOffer.class, command.offerId());
                    require(old.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    merchant.sell(old.category());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, old.category(), MarketScene.WHOLESALE.name());
                    ListingLifecycleCases.validateSupplier(
                            tx, old.merchantId(), old.fulfillmentMode(), old.supplierId());
                    boolean keepPublished = old.isPublished() && merchant.selfOperated();
                    var next = old.reprice(
                            command.minOrderQty(), command.purchaseStep(), command.tiers(), keepPublished,
                            runtime.now());
                    tx.save(next, old.version());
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
                    // 1. 按库存 -> 批发 Offer 顺序加锁，先完成全量参数、图片与履约校验（失败时线上在售状态绝对不变）
                    runtime.validation().requireSceneEnabled(MarketScene.WHOLESALE.name());
                    var offerPeek = tx.get(WholesaleOffer.class, command.offerId());
                    tx.getForUpdate(InventoryItem.class, offerPeek.stockId());
                    var old = tx.getForUpdate(WholesaleOffer.class, command.offerId());
                    var merchant = validateWholesaleRevision(tx, actor, old, command);
                    ListingLifecycleCases.resolveAndValidateRevisedFulfillment(
                            tx,
                            old.merchantId(),
                            old.fulfillmentMode(),
                            old.supplierId(),
                            old.supplierSkuCode(),
                            old.supplierCostCents(),
                            command.fulfillmentMode(),
                            command.supplierId(),
                            command.supplierSkuCode(),
                            command.supplierCostCents());
                    PackagingRule nextPackaging = PackagingRule.resolveRevise(
                            old.packagingRule(), old.unit(), command.baseUnit(), command.unitsPerPackage());
                    SamplePolicy nextSample = SamplePolicy.resolveRevise(
                            old.samplePolicy(), command.sampleUnitPriceCents(), command.maxSampleQty());
                    boolean keepPublished = old.isPublished() && merchant.selfOperated();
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
                            command.supplierCostCents(),
                            nextPackaging,
                            nextSample,
                            keepPublished,
                            runtime.now());
                    // 2. 全部校验通过后：非自营在售商品原子自动下架重审；自营在售商品保持 PUBLISHED 并推进版本号
                    if (old.isPublished() && !keepPublished) {
                        var suspended = old.suspend("修订内容自动下架");
                        eventJournal.emit(tx, actor, OutboxEventType.LISTING_SUSPENDED, suspended.toListing());
                    }
                    tx.save(next, old.version());
                    eventJournal.emit(tx, actor, OutboxEventType.WHOLESALE_OFFER_CHANGED, next);
                    return next;
                });
    }

    private Merchant validateWholesaleCreate(Repository tx, Actor actor, Commands.WholesaleCreate command) {
        runtime.validation().requireSceneEnabled(MarketScene.WHOLESALE.name());
        var merchant = tx.getForUpdate(Merchant.class, command.merchantId());
        merchant.sell(command.category());
        runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
        runtime.validation().requireCategory(tx, command.category(), MarketScene.WHOLESALE.name());
        validateMixedBatchBinding(tx, command);
        require(command.stock() >= 0 && command.stock() <= 1_000_000, TradeErrorCode.INVALID_STOCK);
        runtime.validation().productImages(tx, actor, command.merchantId(), command.images());
        ListingLifecycleCases.validateSupplier(
                tx, command.merchantId(), command.fulfillmentMode(), command.supplierId());
        return merchant;
    }

    private void validateMixedBatchBinding(ReadRepository tx, Commands.WholesaleCreate command) {
        if (command.mixedGroupId() == null || command.mixedGroupId().isBlank()) {
            return;
        }
        var policy = tx.get(MixedBatchPolicy.class, command.mixedGroupId());
        require(policy.merchantId().equals(command.merchantId()), WholesaleErrorCode.MIXED_GROUP_MISMATCH);
        if (policy.thresholdTypeEnum().isQuantity()) {
            require(policy.quantityUnit().equals(command.unit()), WholesaleErrorCode.MIXED_UNIT_MISMATCH);
        }
    }

    private Merchant validateWholesaleRevision(
            Repository tx, Actor actor, WholesaleOffer old, Commands.WholesaleRevise command) {
        require(old.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
        var merchant = tx.get(Merchant.class, old.merchantId());
        merchant.sell(old.category());
        runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
        runtime.validation().requireCategory(tx, old.category(), MarketScene.WHOLESALE.name());
        runtime.validation().productImages(tx, actor, old.merchantId(), command.images(), old.images());
        return merchant;
    }
}
