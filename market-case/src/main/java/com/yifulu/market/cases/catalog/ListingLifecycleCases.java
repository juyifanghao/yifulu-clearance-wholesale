package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.Commands;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.catalog.ListingArchiveRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingResubmitRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingReviewRequestDTO;
import com.yifulu.market.api.dto.catalog.ListingSuspendRequestDTO;
import com.yifulu.market.api.dto.catalog.MixedCreateRequestDTO;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.types.CommonErrorCode;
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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 清仓批次、批发 Offer、审核/下架和内容修订。 */
@Service
public class ListingLifecycleCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final ClearanceListingFlow clearanceFlow;
    private final WholesaleListingFlow wholesaleFlow;

    public ListingLifecycleCases(CaseSupport support) {
        this(support, support, support, support);
    }

    @Autowired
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "CreateClearanceLot")
    public ClearanceLot clearance(Actor actor, String key, Commands.ClearanceCreate command) {
        return clearanceFlow.clearance(actor, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "CreateMixedBatchPolicy")
    public MixedBatchPolicy mixed(Actor actor, String key, MixedCreateRequestDTO command) {
        return wholesaleFlow.mixed(actor, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "CreateWholesaleOffer")
    public WholesaleOffer wholesale(Actor actor, String key, Commands.WholesaleCreate command) {
        return wholesaleFlow.wholesale(actor, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ReviewListing")
    public Listing reviewListing(Actor actor, String key, ListingReviewRequestDTO command) {
        return commandKernel.write(actor, CommandId.LISTING_REVIEW, key, command, Listing.class, tx -> {
            authorization.platformAny(tx, actor,
                    Set.of(PermissionCatalog.PLATFORM_CLEARANCE_REVIEW, PermissionCatalog.PLATFORM_WHOLESALE_REVIEW));
            Aggregate target = resolveListingTarget(tx, command.listingId());
            boolean clearanceScene = target instanceof ClearanceLot;
            String scene = clearanceScene ? MarketScene.CLEARANCE.name() : MarketScene.WHOLESALE.name();
            authorization.platform(
                    tx,
                    actor,
                    clearanceScene
                            ? PermissionCatalog.PLATFORM_CLEARANCE_REVIEW
                            : PermissionCatalog.PLATFORM_WHOLESALE_REVIEW);
            require(!authorization.isMerchantMember(tx, actor, target.merchantId()),
                    CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
            if (command.approve()) {
                CommandValidation validation = runtime.validation();
                validation.requireSceneEnabled(scene);
                validation.requireSellerTypeAllowed(tx.get(Merchant.class, target.merchantId()).sellerType());
                validateListingTargetInGuard(tx, target);
            }
        }, tx -> {
            // 1. 按库存 -> 商品聚合（ClearanceLot / WholesaleOffer）顺序加锁，直接驱动商品审核状态流转
            Aggregate peek = resolveListingTarget(tx, command.listingId());
            boolean clearanceScene = peek instanceof ClearanceLot;
            String stockId = clearanceScene ? ((ClearanceLot) peek).stockId() : ((WholesaleOffer) peek).stockId();
            tx.getForUpdate(InventoryItem.class, stockId);
            Aggregate content = clearanceScene
                    ? tx.getForUpdate(ClearanceLot.class, command.listingId())
                    : tx.getForUpdate(WholesaleOffer.class, command.listingId());
            String scene = clearanceScene ? MarketScene.CLEARANCE.name() : MarketScene.WHOLESALE.name();
            var merchant = tx.get(Merchant.class, content.merchantId());
            require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
            if (command.approve()) {
                runtime.validation().requireSceneEnabled(scene);
                runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
            }
            long current = content.version();
            require(current == command.expectedContentVersion(), CatalogErrorCode.CONTENT_VERSION_CONFLICT);
            // 2. 审核通过时复核类目、有效期与代发供应商，直接更新商品自身审核状态并落库
            if (command.approve()) {
                validateApprovedContent(tx, merchant, content);
            }
            Listing next;
            if (content instanceof ClearanceLot lot) {
                var reviewed = lot.review(command.approve(), command.reason(), current, runtime.now());
                tx.save(reviewed, lot.version());
                next = reviewed.toListing();
            } else {
                var offer = (WholesaleOffer) content;
                var reviewed = offer.review(command.approve(), command.reason(), current, runtime.now());
                tx.save(reviewed, offer.version());
                next = reviewed.toListing();
            }
            eventJournal.recordReview(
                    tx,
                    actor,
                    next.merchantId(),
                    next.scene() + "_LISTING",
                    next.id(),
                    current,
                    command.approve() ? "APPROVED" : "REJECTED",
                    command.reason(),
                    content);
            eventJournal.emit(tx, actor,
                    command.approve() ? OutboxEventType.LISTING_PUBLISHED : OutboxEventType.LISTING_REJECTED, next);
            return next;
        });
    }

    private void validateListingTargetInGuard(ReadRepository tx, Aggregate target) {
        if (target instanceof ClearanceLot lot) {
            runtime.validation().requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
            validateSupplier(tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId());
            return;
        }
        var offer = (WholesaleOffer) target;
        runtime.validation().requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
        validateSupplier(tx, offer.merchantId(), offer.fulfillmentMode(), offer.supplierId());
    }

    private void validateApprovedContent(ReadRepository tx, Merchant merchant, Aggregate content) {
        if (content instanceof ClearanceLot lot) {
            merchant.sell(lot.category());
            runtime.validation().requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
            require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
            validateSupplier(tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId());
        } else if (content instanceof WholesaleOffer offer) {
            merchant.sell(offer.category());
            runtime.validation().requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
            validateSupplier(tx, offer.merchantId(), offer.fulfillmentMode(), offer.supplierId());
        }
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "SuspendListing")
    public Listing suspendListing(Actor actor, String key, ListingSuspendRequestDTO command) {
        return commandKernel.write(actor, CommandId.LISTING_SUSPEND, key, command, Listing.class, tx -> {
            Aggregate target = resolveListingTarget(tx, command.listingId());
            String merchantPermission = target instanceof ClearanceLot
                    ? PermissionCatalog.MERCHANT_CLEARANCE_EDIT
                    : PermissionCatalog.MERCHANT_WHOLESALE_EDIT;
            if (!authorization.hasMerchantPermission(tx, actor, target.merchantId(), merchantPermission)) {
                authorization.platform(tx, actor, PermissionCatalog.PLATFORM_CATALOG_MANAGE);
                require(!authorization.isMerchantMember(tx, actor, target.merchantId()),
                        CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
            }
        }, tx -> {
            Aggregate peek = resolveListingTarget(tx, command.listingId());
            boolean clearanceScene = peek instanceof ClearanceLot;
            String stockId = clearanceScene ? ((ClearanceLot) peek).stockId() : ((WholesaleOffer) peek).stockId();
            tx.getForUpdate(InventoryItem.class, stockId);
            Listing next;
            if (clearanceScene) {
                var lot = tx.getForUpdate(ClearanceLot.class, command.listingId());
                var suspended = lot.suspend(command.reason());
                tx.save(suspended, lot.version());
                next = suspended.toListing();
            } else {
                var offer = tx.getForUpdate(WholesaleOffer.class, command.listingId());
                var suspended = offer.suspend(command.reason());
                tx.save(suspended, offer.version());
                next = suspended.toListing();
            }
            eventJournal.emit(tx, actor, OutboxEventType.LISTING_SUSPENDED, next);
            return next;
        });
    }

    /** 0 成交废品/错录商品软归档（ARCHIVED），释放原批发 SKU 编码供重用，严禁归档已有预占/已售或历史订单商品。 */
    @RetryOnDeadlock
    @IdempotentCommand(command = "ArchiveListing")
    public Listing archiveListing(Actor actor, String key, ListingArchiveRequestDTO command) {
        return commandKernel.write(actor, CommandId.LISTING_ARCHIVE, key, command, Listing.class, tx -> {
            Checks.notNull(command, "COMMAND");
            Aggregate target = resolveListingTarget(tx, command.listingId());
            String merchantPermission = target instanceof ClearanceLot
                    ? PermissionCatalog.MERCHANT_CLEARANCE_EDIT
                    : PermissionCatalog.MERCHANT_WHOLESALE_EDIT;
            if (!authorization.hasMerchantPermission(tx, actor, target.merchantId(), merchantPermission)) {
                authorization.platform(tx, actor, PermissionCatalog.PLATFORM_CATALOG_MANAGE);
                require(!authorization.isMerchantMember(tx, actor, target.merchantId()),
                        CommonErrorCode.SELF_APPROVAL_FORBIDDEN);
            }
        }, tx -> {
            Checks.notNull(command, "COMMAND");
            Aggregate peek = resolveListingTarget(tx, command.listingId());
            boolean clearanceScene = peek instanceof ClearanceLot;
            String stockId = clearanceScene ? ((ClearanceLot) peek).stockId() : ((WholesaleOffer) peek).stockId();
            var stock = tx.getForUpdate(InventoryItem.class, stockId);
            require(stock.reserved() == 0 && stock.sold() == 0, CatalogErrorCode.RESERVED_LOT_CANNOT_CHANGE);
            require(!tx.hasAnyOrderForListing(command.listingId()), CatalogErrorCode.RESERVED_LOT_CANNOT_CHANGE);
            String reason = command.reason() == null || command.reason().isBlank()
                    ? "商家归档清理"
                    : Checks.text(command.reason(), "REASON", 300);
            Listing next;
            if (clearanceScene) {
                var lot = tx.getForUpdate(ClearanceLot.class, command.listingId());
                var archived = lot.archive(reason);
                tx.save(archived, lot.version());
                next = archived.toListing();
            } else {
                var offer = tx.getForUpdate(WholesaleOffer.class, command.listingId());
                var archived = offer.archive(reason);
                tx.save(archived, offer.version());
                next = archived.toListing();
            }
            eventJournal.emit(tx, actor, OutboxEventType.LISTING_ARCHIVED, next);
            return next;
        });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ResubmitListing")
    public Listing resubmitListing(Actor actor, String key, ListingResubmitRequestDTO command) {
        return commandKernel.write(actor, CommandId.LISTING_RESUBMIT, key, command, Listing.class, tx -> {
            Aggregate target = resolveListingTarget(tx, command.listingId());
            boolean clearanceScene = target instanceof ClearanceLot;
            String scene = clearanceScene ? MarketScene.CLEARANCE.name() : MarketScene.WHOLESALE.name();
            var merchant = authorization.merchant(
                    tx,
                    actor,
                    target.merchantId(),
                    clearanceScene
                            ? PermissionCatalog.MERCHANT_CLEARANCE_EDIT
                            : PermissionCatalog.MERCHANT_WHOLESALE_EDIT);
            runtime.validation().requireSceneEnabled(scene);
            runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
            validateListingTargetInGuard(tx, target);
        }, tx -> {
            // 1. 按库存 -> 商品聚合顺序加锁，校验板块、商家与目标商品可重新送审条件
            Aggregate peek = resolveListingTarget(tx, command.listingId());
            boolean clearanceScene = peek instanceof ClearanceLot;
            String stockId = clearanceScene ? ((ClearanceLot) peek).stockId() : ((WholesaleOffer) peek).stockId();
            var stock = tx.getForUpdate(InventoryItem.class, stockId);
            String scene = clearanceScene ? MarketScene.CLEARANCE.name() : MarketScene.WHOLESALE.name();
            runtime.validation().requireSceneEnabled(scene);
            Listing next;
            if (clearanceScene) {
                var lot = tx.getForUpdate(ClearanceLot.class, command.listingId());
                var merchant = tx.get(Merchant.class, lot.merchantId());
                require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                merchant.sell(lot.category());
                runtime.validation().requireCategory(tx, lot.category(), MarketScene.CLEARANCE.name());
                require(runtime.now().isBefore(lot.expiresAt()), CatalogErrorCode.LISTING_EXPIRED);
                require(!lot.isTakeAll() || stock.sold() == 0, CatalogErrorCode.LOT_ALREADY_SOLD);
                validateSupplier(tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId());
                var resubmitted = lot.resubmit();
                tx.save(resubmitted, lot.version());
                next = resubmitted.toListing();
            } else {
                var offer = tx.getForUpdate(WholesaleOffer.class, command.listingId());
                var merchant = tx.get(Merchant.class, offer.merchantId());
                require(merchant.isActive(), MerchantErrorCode.MERCHANT_NOT_ACTIVE);
                runtime.validation().requireSellerTypeAllowed(merchant.sellerType());
                merchant.sell(offer.category());
                runtime.validation().requireCategory(tx, offer.category(), MarketScene.WHOLESALE.name());
                validateSupplier(tx, offer.merchantId(), offer.fulfillmentMode(), offer.supplierId());
                var resubmitted = offer.resubmit();
                tx.save(resubmitted, offer.version());
                next = resubmitted.toListing();
            }
            eventJournal.emit(tx, actor, OutboxEventType.LISTING_RESUBMITTED, next);
            return next;
        });
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "RepriceWholesaleOffer")
    public WholesaleOffer reprice(Actor actor, String key, Commands.Reprice command) {
        return wholesaleFlow.reprice(actor, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ReviseClearance")
    public ClearanceLot reviseClearance(Actor actor, String key, Commands.ClearanceRevise command) {
        return clearanceFlow.reviseClearance(actor, key, command);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ReviseWholesale")
    public WholesaleOffer reviseWholesale(Actor actor, String key, Commands.WholesaleRevise command) {
        return wholesaleFlow.reviseWholesale(actor, key, command);
    }

    public static Aggregate resolveListingTarget(ReadRepository tx, String listingId) {
        if (listingId == null || listingId.isBlank()) {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }
        if (listingId.startsWith("off")) {
            var offer = tx.find(WholesaleOffer.class, listingId);
            if (offer.isPresent()) {
                return offer.get();
            }
            return tx.find(ClearanceLot.class, listingId)
                    .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
        }
        var lot = tx.find(ClearanceLot.class, listingId);
        if (lot.isPresent()) {
            return lot.get();
        }
        return tx.find(WholesaleOffer.class, listingId)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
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
