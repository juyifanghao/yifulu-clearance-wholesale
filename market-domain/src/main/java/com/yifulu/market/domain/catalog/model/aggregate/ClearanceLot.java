package com.yifulu.market.domain.catalog.model.aggregate;
import com.yifulu.market.domain.catalog.model.valobj.CatalogErrorCode;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.catalog.model.valobj.PackagingRule;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.shared.model.valobj.Money;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.OmitIfNull;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;
/** 清仓批次聚合：承载物理组成、销售定义及审核上架生命周期状态；可售、预占、已售数量由 InventoryItem 唯一维护。 */
@AggregateCode("ClearanceLot")
public record ClearanceLot(String id, long version, String merchantId, String title, String category,
        String saleMode, List<AssetLine> assets, long unitOrLotPriceCents,
        boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
        long deliveryFeeCents, Instant expiresAt,
        FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
        Long supplierCostCents,
        String state, String reviewReason, Instant publishedAt, String stockId,
        PackagingRule packagingRule, List<String> allowedPickupPointIds) implements Aggregate {
    public static final String TAKE_ALL_SALE_UNIT = "整批";

    public record AssetLine(String assetRef, String name, int quantity, String unit,
            @OmitIfNull Long allocatedPriceCents) {
        public AssetLine {
            Checks.text(assetRef, "ASSET_REF", 100);
            Checks.text(name, "ASSET_NAME", 200);
            Checks.qty(quantity);
            unit = Checks.text(unit, "UNIT", 30);
            if (allocatedPriceCents != null) {
                require(allocatedPriceCents > 0L, SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE);
            }
        }

        public AssetLine(String assetRef, String name, int quantity, String unit) {
            this(assetRef, name, quantity, unit, null);
        }
    }
    public ClearanceLot {
        Checks.text(id, "ID", 80);
        Checks.text(merchantId, "MERCHANT", 80);
        Checks.text(title, "TITLE", 160);
        Checks.text(category, "CATEGORY", 80);
        ClearanceSaleMode parsedSaleMode = ClearanceSaleMode.parse(saleMode);
        saleMode = parsedSaleMode.name();
        require(assets != null && !assets.isEmpty() && assets.size() <= 100, CatalogErrorCode.INVALID_ASSET_LINES);
        assets = List.copyOf(assets);
        require(assets.stream()
                .map(asset -> asset.assetRef().strip().toUpperCase(Locale.ROOT))
                .distinct()
                .count() == assets.size(), CatalogErrorCode.DUPLICATE_ASSET);
        require(!parsedSaleMode.isPiece() || assets.size() == 1, CatalogErrorCode.PIECE_REQUIRES_HOMOGENEOUS_ASSET);
        Checks.amount(unitOrLotPriceCents);
        require(unitOrLotPriceCents > 0, SharedDomainErrorCode.PRICE_MUST_BE_POSITIVE);
        boolean hasAnyAllocation = assets.stream().anyMatch(asset -> asset.allocatedPriceCents() != null);
        if (hasAnyAllocation && parsedSaleMode.isTakeAll()) {
            long sumAllocated = 0L;
            for (AssetLine asset : assets) {
                Long allocated = asset.allocatedPriceCents();
                require(allocated != null, CommonErrorCode.INVALID_ARGUMENT);
                try {
                    sumAllocated = Math.addExact(sumAllocated, allocated);
                } catch (ArithmeticException ex) {
                    throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
                }
            }
            require(sumAllocated == unitOrLotPriceCents, CommonErrorCode.INVALID_ARGUMENT);
        }
        Checks.notNull(disclosure, "DISCLOSURE");
        require(deliveryMethods != null && !deliveryMethods.isEmpty(), CommonErrorCode.INVALID_DELIVERY);
        deliveryMethods = Set.copyOf(deliveryMethods);
        Checks.amount(deliveryFeeCents);
        Checks.notNull(expiresAt, "EXPIRY");
        fulfillmentMode = fulfillmentMode == null ? FulfillmentMode.COMPANY_WAREHOUSE : fulfillmentMode;
        supplierId = supplierId == null ? "" : supplierId.strip();
        supplierSkuCode = supplierSkuCode == null ? "" : supplierSkuCode.strip();
        if (!supplierSkuCode.isEmpty())
            Checks.text(supplierSkuCode, "SUPPLIER_SKU_CODE", 80);
        if (fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP) {
            Checks.text(supplierId, "SUPPLIER_ID", 80);
            require(!deliveryMethods.contains(DeliveryMethod.PICKUP),
                    SharedDomainErrorCode.DROPSHIP_PICKUP_NOT_SUPPORTED);
        } else {
            require(supplierId.isEmpty(), SharedDomainErrorCode.WAREHOUSE_SUPPLIER_NOT_ALLOWED);
            require(supplierSkuCode.isEmpty(), SharedDomainErrorCode.WAREHOUSE_SUPPLIER_NOT_ALLOWED);
            require(supplierCostCents == null, SharedDomainErrorCode.WAREHOUSE_SUPPLIER_NOT_ALLOWED);
        }
        if (supplierCostCents != null)
            Checks.amount(supplierCostCents);
        state = state == null || state.isBlank()
                ? ListingState.PENDING_REVIEW.name()
                : ListingState.parse(state).name();
        reviewReason = reviewReason == null ? "" : reviewReason;
        if (!reviewReason.isEmpty()) {
            Checks.text(reviewReason, "REVIEW_REASON", 500);
        }
        stockId = stockId == null || stockId.isBlank() ? id : stockId.strip();
        String expectedSaleUnit = resolveSaleUnit(parsedSaleMode, assets);
        packagingRule = packagingRule == null ? PackagingRule.single(expectedSaleUnit) : packagingRule;
        require(packagingRule.saleUnit().equals(expectedSaleUnit), CatalogErrorCode.INVALID_PACKAGING_RULE);
        if (parsedSaleMode.isTakeAll()) {
            require(!packagingRule.hasMultiUnitConversion(), CatalogErrorCode.INVALID_PACKAGING_RULE);
        }
        if (allowedPickupPointIds == null || allowedPickupPointIds.isEmpty()) {
            allowedPickupPointIds = List.of();
        } else {
            allowedPickupPointIds = allowedPickupPointIds.stream()
                    .filter(item -> item != null && !item.isBlank())
                    .map(item -> Checks.text(item, "PICKUP_POINT_ID", 80))
                    .distinct()
                    .toList();
        }
    }

    public static String resolveSaleUnit(ClearanceSaleMode parsedSaleMode, List<AssetLine> assets) {
        return parsedSaleMode.isTakeAll() ? TAKE_ALL_SALE_UNIT : assets.get(0).unit();
    }

    public ClearanceLot(String id, long version, String merchantId, String title, String category,
            String saleMode, List<AssetLine> assets, long unitOrLotPriceCents,
            boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
            Long supplierCostCents,
            String state, String reviewReason, Instant publishedAt, String stockId,
            PackagingRule packagingRule) {
        this(id, version, merchantId, title, category, saleMode, assets, unitOrLotPriceCents, negotiable, disclosure,
                deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode,
                supplierCostCents, state, reviewReason, publishedAt, stockId, packagingRule, List.of());
    }
    public ClearanceLot(String id, long version, String merchantId, String title, String category,
            String saleMode, List<AssetLine> assets, long unitOrLotPriceCents,
            boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
            Long supplierCostCents,
            String state, String reviewReason, Instant publishedAt, String stockId) {
        this(id, version, merchantId, title, category, saleMode, assets, unitOrLotPriceCents, negotiable, disclosure,
                deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode,
                supplierCostCents, state, reviewReason, publishedAt, stockId, null, List.of());
    }
    public ClearanceLot(String id, long version, String merchantId, String title, String category,
            String saleMode, List<AssetLine> assets, long unitOrLotPriceCents,
            boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt,
            FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode,
            Long supplierCostCents) {
        this(id, version, merchantId, title, category, saleMode, assets, unitOrLotPriceCents, negotiable, disclosure,
                deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId, supplierSkuCode,
                supplierCostCents, ListingState.PENDING_REVIEW.name(), "", null, id, null);
    }
    public ClearanceLot(String id, long version, String merchantId, String title, String category,
            String saleMode, List<AssetLine> assets, long unitOrLotPriceCents,
            boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents, Instant expiresAt) {
        this(id, version, merchantId, title, category, saleMode, assets, unitOrLotPriceCents, negotiable, disclosure,
                deliveryMethods, deliveryFeeCents, expiresAt, FulfillmentMode.COMPANY_WAREHOUSE, "", "", null,
                ListingState.PENDING_REVIEW.name(), "", null, id, null);
    }
    public record PublicDisclosure(
            String id,
            long version,
            String merchantId,
            String title,
            String category,
            String saleMode,
            List<AssetLine> assets,
            long unitOrLotPriceCents,
            boolean negotiable,
            Disclosure disclosure,
            Set<DeliveryMethod> deliveryMethods,
            long deliveryFeeCents,
            Instant expiresAt,
            FulfillmentMode fulfillmentMode,
            PackagingRule packagingRule) {}

    /** 供订单披露快照使用的脱敏视图：不向买家暴露内部供应商成本与货号。 */
    public PublicDisclosure publicDisclosureMap() {
        return new PublicDisclosure(
                id,
                version,
                merchantId,
                title,
                category,
                saleMode,
                assets,
                unitOrLotPriceCents,
                negotiable,
                disclosure,
                deliveryMethods,
                deliveryFeeCents,
                expiresAt,
                fulfillmentMode,
                packagingRule);
    }
    public ClearanceLot forConditionReview() {
        return new ClearanceLot(id, version + 1, merchantId, title, category, saleMode, assets, unitOrLotPriceCents,
                negotiable, disclosure, deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents, state, reviewReason, publishedAt, stockId, packagingRule);
    }

    public ListingState reviewState() {
        return ListingState.parse(state);
    }

    public ListingState stateEnum() {
        return reviewState();
    }

    public boolean isPublished() {
        return reviewState().isPublished();
    }

    public boolean isSuspended() {
        return reviewState().isSuspended();
    }

    public void purchasable() {
        require(isPublished(), CatalogErrorCode.LISTING_NOT_PUBLISHED);
    }

    public ClearanceLot review(boolean approved, String reason, long expectedContentVersion, Instant now) {
        require(reviewState().isReviewable(), CatalogErrorCode.INVALID_LISTING_STATE);
        require(version == expectedContentVersion, CatalogErrorCode.CONTENT_VERSION_CONFLICT);
        Checks.text(reason, "REVIEW_REASON", 500);
        return new ClearanceLot(id, version + 1, merchantId, title, category, saleMode, assets, unitOrLotPriceCents,
                negotiable, disclosure, deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents,
                (approved ? ListingState.PUBLISHED : ListingState.REJECTED).name(), reason, approved ? now : null,
                stockId, packagingRule, allowedPickupPointIds);
    }

    public ClearanceLot suspend(String reason) {
        require(reviewState().isPublished(), CatalogErrorCode.INVALID_LISTING_STATE);
        Checks.text(reason, "REASON", 500);
        return new ClearanceLot(id, version + 1, merchantId, title, category, saleMode, assets, unitOrLotPriceCents,
                negotiable, disclosure, deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents, ListingState.SUSPENDED.name(), reason, publishedAt, stockId,
                packagingRule, allowedPickupPointIds);
    }

    public ClearanceLot resubmit() {
        require(reviewState().isResubmittable(), CatalogErrorCode.INVALID_LISTING_STATE);
        return new ClearanceLot(id, version + 1, merchantId, title, category, saleMode, assets, unitOrLotPriceCents,
                negotiable, disclosure, deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents, ListingState.PENDING_REVIEW.name(), "", null, stockId,
                packagingRule, allowedPickupPointIds);
    }

    public ClearanceLot archive(String reason) {
        require(reviewState().isArchivable(), CatalogErrorCode.INVALID_LISTING_STATE);
        String normalizedReason = (reason == null || reason.isBlank()) ? "已归档清理" : Checks.text(reason, "REASON", 500);
        return new ClearanceLot(id, version + 1, merchantId, title, category, saleMode, assets, unitOrLotPriceCents,
                negotiable, disclosure, deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents, ListingState.ARCHIVED.name(), normalizedReason, null, stockId,
                packagingRule, allowedPickupPointIds);
    }

    public ClearanceLot revise(String newTitle, long newPriceCents, boolean newNegotiable, Disclosure newDisclosure,
            Set<DeliveryMethod> newDeliveryMethods, long newDeliveryFeeCents, Instant newExpiresAt,
            FulfillmentMode newFulfillmentMode, String newSupplierId, String newSupplierSkuCode,
            Long newSupplierCostCents) {
        return revise(newTitle, newPriceCents, newNegotiable, newDisclosure, newDeliveryMethods, newDeliveryFeeCents,
                newExpiresAt, newFulfillmentMode, newSupplierId, newSupplierSkuCode, newSupplierCostCents,
                packagingRule, allowedPickupPointIds, false, null);
    }

    public ClearanceLot revise(String newTitle, long newPriceCents, boolean newNegotiable, Disclosure newDisclosure,
            Set<DeliveryMethod> newDeliveryMethods, long newDeliveryFeeCents, Instant newExpiresAt,
            FulfillmentMode newFulfillmentMode, String newSupplierId, String newSupplierSkuCode,
            Long newSupplierCostCents, PackagingRule nextPackagingRule) {
        return revise(newTitle, newPriceCents, newNegotiable, newDisclosure, newDeliveryMethods, newDeliveryFeeCents,
                newExpiresAt, newFulfillmentMode, newSupplierId, newSupplierSkuCode, newSupplierCostCents,
                nextPackagingRule, allowedPickupPointIds, false, null);
    }

    public ClearanceLot revise(String newTitle, long newPriceCents, boolean newNegotiable, Disclosure newDisclosure,
            Set<DeliveryMethod> newDeliveryMethods, long newDeliveryFeeCents, Instant newExpiresAt,
            FulfillmentMode newFulfillmentMode, String newSupplierId, String newSupplierSkuCode,
            Long newSupplierCostCents, PackagingRule nextPackagingRule, boolean keepPublished, Instant now) {
        return revise(newTitle, newPriceCents, newNegotiable, newDisclosure, newDeliveryMethods, newDeliveryFeeCents,
                newExpiresAt, newFulfillmentMode, newSupplierId, newSupplierSkuCode, newSupplierCostCents,
                nextPackagingRule, allowedPickupPointIds, keepPublished, now);
    }

    public ClearanceLot revise(String newTitle, long newPriceCents, boolean newNegotiable, Disclosure newDisclosure,
            Set<DeliveryMethod> newDeliveryMethods, long newDeliveryFeeCents, Instant newExpiresAt,
            FulfillmentMode newFulfillmentMode, String newSupplierId, String newSupplierSkuCode,
            Long newSupplierCostCents, PackagingRule nextPackagingRule, List<String> nextAllowedPickupPointIds,
            boolean keepPublished, Instant now) {
        boolean stayLive = keepPublished && isPublished();
        String nextState = stayLive ? ListingState.PUBLISHED.name() : ListingState.PENDING_REVIEW.name();
        String nextReason = stayLive ? "自营在售修订直通生效" : "修订披露和价格，须重新审核";
        Instant nextPublishedAt = stayLive ? (publishedAt != null ? publishedAt : now) : null;
        return new ClearanceLot(id, version + 1, merchantId, newTitle, category, saleMode, assets, newPriceCents,
                newNegotiable, newDisclosure, newDeliveryMethods, newDeliveryFeeCents, newExpiresAt,
                newFulfillmentMode, newSupplierId, newSupplierSkuCode, newSupplierCostCents,
                nextState, nextReason, nextPublishedAt, stockId,
                nextPackagingRule == null ? packagingRule : nextPackagingRule,
                nextAllowedPickupPointIds == null ? allowedPickupPointIds : nextAllowedPickupPointIds);
    }

    public ClearanceLot withReviewProjection(
            String nextState, String nextReviewReason, Instant nextPublishedAt, String nextStockId) {
        return new ClearanceLot(id, version, merchantId, title, category, saleMode, assets, unitOrLotPriceCents,
                negotiable, disclosure, deliveryMethods, deliveryFeeCents, expiresAt, fulfillmentMode, supplierId,
                supplierSkuCode, supplierCostCents, nextState, nextReviewReason, nextPublishedAt, nextStockId,
                packagingRule, allowedPickupPointIds);
    }

    /** 构造统一只读挂牌投影视图，供审核列表与兼容接口响应复用。 */
    public Listing toListing() {
        return new Listing(id, version, merchantId, MarketScene.CLEARANCE.name(), id, version, state, reviewReason,
                publishedAt, stockId);
    }

    public ClearanceSaleMode saleModeEnum() {
        return ClearanceSaleMode.parse(saleMode);
    }

    public boolean isTakeAll() {
        return saleModeEnum().isTakeAll();
    }

    public int sellableUnits() {
        return saleModeEnum().isTakeAll() ? 1 : assets.get(0).quantity();
    }

    public boolean isExpired(Instant now) {
        Checks.notNull(now, "NOW");
        return !now.isBefore(expiresAt);
    }

    public long total(int units) {
        Checks.qty(units);
        require(!saleModeEnum().isTakeAll() || units == 1, CatalogErrorCode.TAKE_ALL_REQUIRES_ONE_LOT);
        return new Money(unitOrLotPriceCents).multiply(units).cents();
    }
}
