package com.yifulu.market.cases;

import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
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
                    CommandValidation validation = runtime.validation();
                    validation.requireSceneEnabled(MarketScene.CLEARANCE.name());
                    Merchant merchant = tx.getForUpdate(Merchant.class, command.merchantId());
                    merchant.sell(command.category());
                    validation.requireSellerTypeAllowed(merchant.sellerType());
                    validation.requireCategory(tx, command.category(), MarketScene.CLEARANCE.name());
                    require(command.expiresAt() != null, CommonErrorCode.INVALID_INSTANT);
                    require(runtime.now().isBefore(command.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                    require(command.disclosure() != null, CatalogErrorCode.INVALID_CONDITION);
                    validation.productImages(tx, actor, command.disclosure().images());
                    ListingLifecycleCases.validateSupplier(
                            tx, command.merchantId(), command.fulfillmentMode(), command.supplierId());
                    // 2. 构造清仓批次、独占物理资产并初始化库存与待审核挂牌
                    var lot = new ClearanceLot(
                            runtime.id("lot"),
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
                                runtime.security().hash(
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
                    eventJournal.emit(tx, actor, OutboxEventType.CLEARANCE_LISTING_SUBMITTED, lot);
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
                    // 1. 按库存 -> 挂牌 -> 清仓批次顺序加锁，校验版本、已下架、无预占且整批未售出
                    runtime.validation().requireSceneEnabled(MarketScene.CLEARANCE.name());
                    var listingPeek = tx.get(Listing.class, command.lotId());
                    var stock = tx.getForUpdate(InventoryItem.class, listingPeek.stockId());
                    var listing = tx.getForUpdate(Listing.class, command.lotId());
                    var old = tx.getForUpdate(ClearanceLot.class, command.lotId());
                    ListingLifecycleCases.requireEditableTarget(tx, listing, old, MarketScene.CLEARANCE);
                    require(old.version() == command.expectedVersion(), CommonErrorCode.VERSION_CONFLICT);
                    var merchant = tx.get(Merchant.class, old.merchantId());
                    merchant.sell(old.category());
                    runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                    runtime.validation().requireCategory(tx, old.category(), MarketScene.CLEARANCE.name());
                    require(!listing.isPublished(), CommonErrorCode.SUSPEND_BEFORE_REVISION);
                    require(stock.reserved() == 0, CatalogErrorCode.RESERVED_LOT_CANNOT_CHANGE);
                    require(!old.isTakeAll() || stock.sold() == 0, CatalogErrorCode.LOT_ALREADY_SOLD);
                    require(command.expiresAt() != null, CommonErrorCode.INVALID_INSTANT);
                    require(command.expiresAt().isAfter(runtime.now()), CatalogErrorCode.LISTING_EXPIRED);
                    require(command.disclosure() != null, CatalogErrorCode.INVALID_CONDITION);
                    runtime.validation().productImages(tx, actor, command.disclosure().images());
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
                    ListingLifecycleCases.validateSupplier(tx, old.merchantId(), resolvedMode, resolvedSupplier);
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
                    eventJournal.emit(tx, actor, OutboxEventType.CLEARANCE_LISTING_REVISED, next);
                    return next;
                });
    }
}
