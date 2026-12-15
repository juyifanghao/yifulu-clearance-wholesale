package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.catalog.model.valobj.PackagingRule;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import java.util.Locale;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** 清仓批次创建与内容修订子流程（由 ListingLifecycleCases 编排委托）。 */
final class ClearanceListingFlow {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;

    ClearanceListingFlow(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    ClearanceLot clearance(Actor actor, String key, Commands.ClearanceCreate command) {
        return commandKernel.write(
                actor,
                CommandId.CLEARANCE_CREATE,
                key,
                command,
                ClearanceLot.class,
                tx -> {
                    Merchant merchant = authorization.merchant(tx, actor, command.merchantId(),
                            PermissionCatalog.MERCHANT_CLEARANCE_CREATE);
                    CommandValidation validation = runtime.validation();
                    validation.requireSceneEnabled(MarketScene.CLEARANCE.name());
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                },
                tx -> {
                    // 1. 校验清仓板块、商家经营资质、类目、有效期、实拍图与代发供应商
                    Merchant merchant = validateClearanceCreate(tx, actor, command);
                    boolean autoPublish = Boolean.TRUE.equals(command.publishImmediately()) && merchant.selfOperated();
                    // 2. 构造清仓批次、独占物理资产并初始化库存与挂牌（自营直通时直接 PUBLISHED）
                    PackagingRule packagingRule = null;
                    if (command.baseUnit() != null || command.unitsPerPackage() != null) {
                        ClearanceSaleMode parsedSaleMode = ClearanceSaleMode.parse(command.saleMode());
                        require(
                                command.assets() != null && !command.assets().isEmpty(),
                                CatalogErrorCode.INVALID_ASSET_LINES);
                        String saleUnit = ClearanceLot.resolveSaleUnit(parsedSaleMode, command.assets());
                        packagingRule = PackagingRule.resolve(
                                saleUnit, command.baseUnit(), command.unitsPerPackage());
                    }
                    String lotId = runtime.id("lot");
                    var lot = new ClearanceLot(
                            lotId,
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
                            command.supplierCostCents(),
                            autoPublish ? ListingState.PUBLISHED.name() : ListingState.PENDING_REVIEW.name(),
                            autoPublish ? "自营上架直通生效" : "",
                            autoPublish ? runtime.now() : null,
                            lotId,
                            packagingRule,
                            command.allowedPickupPointIds());
                    tx.save(
                            new InventoryItem(lot.id(), 0, lot.merchantId(), lot.sellableUnits(), 0, 0, false),
                            -1);
                    tx.save(lot, -1);
                    eventJournal.emit(tx, actor, OutboxEventType.CLEARANCE_LISTING_SUBMITTED, lot);
                    if (autoPublish) {
                        eventJournal.emit(tx, actor, OutboxEventType.LISTING_PUBLISHED, lot.toListing());
                    }
                    return lot;
                });
    }

    ClearanceLot reviseClearance(Actor actor, String key, Commands.ClearanceRevise command) {
        return commandKernel.write(
                actor,
                CommandId.CLEARANCE_REVISE,
                key,
                command,
                ClearanceLot.class,
                tx -> {
                    var lot = tx.get(ClearanceLot.class, command.lotId());
                    var merchant = authorization.merchant(tx, actor, lot.merchantId(),
                            PermissionCatalog.MERCHANT_CLEARANCE_EDIT);
                    runtime.validation().requireSceneEnabled(MarketScene.CLEARANCE.name());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
                },
                tx -> {
                    // 1. 按库存 -> 清仓批次顺序加锁，先完成全量版本、锁定、有效期、图片、履约与字段校验（失败时线上在售状态绝对不变）
                    runtime.validation().requireSceneEnabled(MarketScene.CLEARANCE.name());
                    var lotPeek = tx.get(ClearanceLot.class, command.lotId());
                    var stock = tx.getForUpdate(InventoryItem.class, lotPeek.stockId());
                    var old = tx.getForUpdate(ClearanceLot.class, command.lotId());
                    Merchant merchant = validateClearanceRevision(tx, actor, stock, old, command);
                    var fulfillment = ListingLifecycleCases.resolveAndValidateRevisedFulfillment(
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
                    String saleUnit = ClearanceLot.resolveSaleUnit(old.saleModeEnum(), old.assets());
                    PackagingRule nextPackaging = PackagingRule.resolveRevise(
                            old.packagingRule(), saleUnit, command.baseUnit(), command.unitsPerPackage());
                    boolean keepPublished = old.isPublished() && merchant.selfOperated();
                    var next = old.revise(
                            command.title(),
                            command.priceCents(),
                            command.negotiable(),
                            command.disclosure(),
                            command.deliveryMethods(),
                            command.deliveryFeeCents(),
                            command.expiresAt(),
                            fulfillment.mode(),
                            fulfillment.supplierId(),
                            fulfillment.supplierSkuCode(),
                            fulfillment.supplierCostCents(),
                            nextPackaging,
                            command.allowedPickupPointIds(),
                            keepPublished,
                            runtime.now());
                    // 2. 全部校验通过后：非自营在售批次自动下架重审；自营在售批次保持 PUBLISHED 并推进版本号
                    if (old.isPublished() && !keepPublished) {
                        var suspended = old.suspend("修订披露自动下架");
                        eventJournal.emit(tx, actor, OutboxEventType.LISTING_SUSPENDED, suspended.toListing());
                    }
                    tx.save(next, old.version());
                    eventJournal.emit(tx, actor, OutboxEventType.CLEARANCE_LISTING_REVISED, next);
                    return next;
                });
    }

    private Merchant validateClearanceCreate(Repository tx, Actor actor, Commands.ClearanceCreate command) {
        CommandValidation validation = runtime.validation();
        validation.requireSceneEnabled(MarketScene.CLEARANCE.name());
        Merchant merchant = tx.getForUpdate(Merchant.class, command.merchantId());
        merchant.sell(command.category());
        validation.requireSellerTypeAllowed(merchant.sellerType());
        validation.requireCategory(tx, command.category(), MarketScene.CLEARANCE.name());
        require(command.expiresAt() != null, CommonErrorCode.INVALID_INSTANT);
        require(runtime.now().isBefore(command.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
        require(command.disclosure() != null, CatalogErrorCode.INVALID_CONDITION);
        validation.productImages(tx, actor, command.merchantId(), command.disclosure().images());
        ListingLifecycleCases.validateSupplier(
                tx, command.merchantId(), command.fulfillmentMode(), command.supplierId());
        return merchant;
    }

    private Merchant validateClearanceRevision(
            Repository tx,
            Actor actor,
            InventoryItem stock,
            ClearanceLot old,
            Commands.ClearanceRevise command) {
        require(old.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
        var merchant = tx.get(Merchant.class, old.merchantId());
        merchant.sell(old.category());
        runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
        runtime.validation().requireCategory(tx, old.category(), MarketScene.CLEARANCE.name());
        require(stock.reserved() == 0, CatalogErrorCode.RESERVED_LOT_CANNOT_CHANGE);
        require(!old.isTakeAll() || stock.sold() == 0, CatalogErrorCode.LOT_ALREADY_SOLD);
        require(command.expiresAt() != null, CommonErrorCode.INVALID_INSTANT);
        require(command.expiresAt().isAfter(runtime.now()), CatalogErrorCode.LISTING_EXPIRED);
        require(command.disclosure() != null, CatalogErrorCode.INVALID_CONDITION);
        runtime.validation().productImages(
                tx, actor, old.merchantId(), command.disclosure().images(), old.disclosure().images());
        return merchant;
    }
}
