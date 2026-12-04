package com.yifulu.market.cases;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.Disclosure;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import static com.yifulu.market.types.BusinessException.require;

/** 公共目录单品/详情读模型组装、同款兄弟 SKU 聚合及批内快照只读缓存。 */
final class CatalogDetailHydrator {
    private static final int MAX_SIBLING_SKUS = 500;
    private static final String AVAILABILITY_AVAILABLE = "AVAILABLE";
    private static final String AVAILABILITY_RESERVED = "RESERVED";
    private static final String AVAILABILITY_SOLD_OUT = "SOLD_OUT";
    private static final String AVAILABILITY_PAUSED = "PAUSED";

    record LegacyAvailability(InventoryItem stock, int rowIndex) {}

    record PickupPointView(
            String id,
            String merchantId,
            String name,
            String address,
            String contactPhone,
            String businessHours) {
        Map<String, Object> toMap() {
            var row = new LinkedHashMap<String, Object>();
            row.put("id", id);
            row.put("merchantId", merchantId);
            row.put("name", name);
            row.put("address", address);
            row.put("contactPhone", contactPhone);
            row.put("businessHours", businessHours);
            return row;
        }
    }

    private record BaseCatalogFields(
            String id,
            String scene,
            String merchantId,
            String merchantName,
            String sellerType,
            long listingVersion,
            int available,
            String availability) {
        BaseCatalogFields withPausedAvailability() {
            return new BaseCatalogFields(
                    id, scene, merchantId, merchantName, sellerType, listingVersion, 0, AVAILABILITY_PAUSED);
        }

        LinkedHashMap<String, Object> toBaseMap() {
            var out = new LinkedHashMap<String, Object>();
            out.put("id", id);
            out.put("scene", scene);
            out.put("merchantId", merchantId);
            out.put("merchantName", merchantName);
            out.put("sellerType", sellerType);
            out.put("listingVersion", listingVersion);
            out.put("available", available);
            out.put("availability", availability);
            return out;
        }
    }

    private record SiblingSkuView(
            String listingId,
            String offerId,
            String skuCode,
            String title,
            Map<String, String> specs,
            String unit,
            int minOrderQty,
            int purchaseStep,
            List<WholesaleOffer.Tier> tiers,
            long priceCents,
            String mixedGroupId,
            String fulfillmentMode,
            long deliveryFeeCents,
            int available,
            String availability) {
        Map<String, Object> toMap() {
            var row = new LinkedHashMap<String, Object>();
            row.put("listingId", listingId);
            row.put("offerId", offerId);
            row.put("skuCode", skuCode);
            row.put("title", title);
            row.put("specs", specs);
            row.put("unit", unit);
            row.put("minOrderQty", minOrderQty);
            row.put("purchaseStep", purchaseStep);
            row.put("tiers", tiers);
            row.put("priceCents", priceCents);
            row.put("mixedGroupId", mixedGroupId);
            row.put("fulfillmentMode", fulfillmentMode);
            row.put("deliveryFeeCents", deliveryFeeCents);
            row.put("available", available);
            row.put("availability", availability);
            return row;
        }
    }

    sealed interface CatalogView permits ClearanceCatalogView, WholesaleCatalogView {
        CatalogView withPausedAvailability();

        Map<String, Object> toMap();
    }

    record ClearanceCatalogView(
            BaseCatalogFields base,
            String title,
            String category,
            String saleMode,
            long priceCents,
            boolean negotiable,
            Disclosure disclosure,
            List<ClearanceLot.AssetLine> assets,
            List<String> deliveryMethods,
            long deliveryFeeCents,
            String fulfillmentMode,
            long contentVersion,
            Instant expiresAt,
            List<PickupPointView> pickupPoints) implements CatalogView {
        @Override
        public ClearanceCatalogView withPausedAvailability() {
            return new ClearanceCatalogView(
                    base.withPausedAvailability(),
                    title,
                    category,
                    saleMode,
                    priceCents,
                    negotiable,
                    disclosure,
                    assets,
                    deliveryMethods,
                    deliveryFeeCents,
                    fulfillmentMode,
                    contentVersion,
                    expiresAt,
                    pickupPoints);
        }

        ClearanceCatalogView withPickupPoints(List<PickupPointView> points) {
            return new ClearanceCatalogView(
                    base,
                    title,
                    category,
                    saleMode,
                    priceCents,
                    negotiable,
                    disclosure,
                    assets,
                    deliveryMethods,
                    deliveryFeeCents,
                    fulfillmentMode,
                    contentVersion,
                    expiresAt,
                    points);
        }

        @Override
        public Map<String, Object> toMap() {
            var result = base.toBaseMap();
            result.put("title", title);
            result.put("category", category);
            result.put("saleMode", saleMode);
            result.put("priceCents", priceCents);
            result.put("negotiable", negotiable);
            result.put("disclosure", disclosure);
            result.put(
                    "assets",
                    assets.stream()
                            .map(asset -> Map.of(
                                    "name", asset.name(),
                                    "quantity", asset.quantity(),
                                    "unit", asset.unit()))
                            .toList());
            result.put("deliveryMethods", deliveryMethods);
            result.put("deliveryFeeCents", deliveryFeeCents);
            result.put("fulfillmentMode", fulfillmentMode);
            result.put("contentVersion", contentVersion);
            result.put("expiresAt", expiresAt);
            if (pickupPoints != null) {
                result.put("pickupPoints", pickupPoints.stream().map(PickupPointView::toMap).toList());
            }
            return result;
        }
    }

    record WholesaleCatalogView(
            BaseCatalogFields base,
            String title,
            String category,
            String spuId,
            String skuCode,
            Map<String, String> specs,
            String unit,
            int minOrderQty,
            int purchaseStep,
            List<WholesaleOffer.Tier> tiers,
            long priceCents,
            String mixedGroupId,
            MixedBatchPolicy mixedPolicy,
            String description,
            List<String> images,
            List<String> deliveryMethods,
            long deliveryFeeCents,
            String fulfillmentMode,
            long contentVersion,
            List<PickupPointView> pickupPoints,
            List<SiblingSkuView> siblingSkus) implements CatalogView {
        @Override
        public WholesaleCatalogView withPausedAvailability() {
            return new WholesaleCatalogView(
                    base.withPausedAvailability(),
                    title,
                    category,
                    spuId,
                    skuCode,
                    specs,
                    unit,
                    minOrderQty,
                    purchaseStep,
                    tiers,
                    priceCents,
                    mixedGroupId,
                    mixedPolicy,
                    description,
                    images,
                    deliveryMethods,
                    deliveryFeeCents,
                    fulfillmentMode,
                    contentVersion,
                    pickupPoints,
                    siblingSkus);
        }

        WholesaleCatalogView withDetailAttachments(List<PickupPointView> points, List<SiblingSkuView> siblings) {
            return new WholesaleCatalogView(
                    base,
                    title,
                    category,
                    spuId,
                    skuCode,
                    specs,
                    unit,
                    minOrderQty,
                    purchaseStep,
                    tiers,
                    priceCents,
                    mixedGroupId,
                    mixedPolicy,
                    description,
                    images,
                    deliveryMethods,
                    deliveryFeeCents,
                    fulfillmentMode,
                    contentVersion,
                    points,
                    siblings);
        }

        @Override
        public Map<String, Object> toMap() {
            var result = base.toBaseMap();
            result.put("title", title);
            result.put("category", category);
            result.put("spuId", spuId);
            result.put("skuCode", skuCode);
            result.put("specs", specs);
            result.put("unit", unit);
            result.put("minOrderQty", minOrderQty);
            result.put("purchaseStep", purchaseStep);
            result.put("tiers", tiers);
            result.put("priceCents", priceCents);
            result.put("mixedGroupId", mixedGroupId);
            if (mixedPolicy != null) {
                result.put("mixedPolicy", mixedPolicy);
            }
            result.put("description", description);
            result.put("images", images);
            result.put("deliveryMethods", deliveryMethods);
            result.put("deliveryFeeCents", deliveryFeeCents);
            result.put("fulfillmentMode", fulfillmentMode);
            result.put("contentVersion", contentVersion);
            if (pickupPoints != null) {
                result.put("pickupPoints", pickupPoints.stream().map(PickupPointView::toMap).toList());
            }
            if (siblingSkus != null) {
                result.put("siblingSkus", siblingSkus.stream().map(SiblingSkuView::toMap).toList());
            }
            return result;
        }
    }

    /** Reuse shared lookup results only inside this batch and its existing read snapshot. */
    static final class PageFacts implements ReadRepository {
        private final ReadRepository source;
        private final Map<Class<?>, Map<String, Optional<? extends Aggregate>>> byType = new HashMap<>();

        PageFacts(ReadRepository source) {
            this.source = Objects.requireNonNull(source);
        }

        @Override
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            if (type != Merchant.class
                    && type != Storefront.class
                    && type != Category.class
                    && type != MixedBatchPolicy.class
                    && type != Supplier.class) {
                return source.find(type, id);
            }
            return byType.computeIfAbsent(type, ignored -> new HashMap<>())
                    .computeIfAbsent(id, key -> source.find(type, key))
                    .map(type::cast);
        }

        @Override
        public <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query) {
            return source.query(type, query);
        }
    }

    private final ReadOnlyCaseRuntime runtime;

    CatalogDetailHydrator(CaseSupport caseSupport) {
        this((ReadOnlyCaseRuntime) caseSupport);
    }

    CatalogDetailHydrator(ReadOnlyCaseRuntime runtime) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    ReadRepository newPageFacts(ReadRepository source) {
        return new PageFacts(source);
    }

    Map<String, Object> hydrateDetail(CatalogReadRepository tx, String id) {
        Listing listing = tx.get(Listing.class, id);
        CommandValidation validation = runtime.validation();
        validation.requireSceneEnabled(listing.scene());
        listing.purchasable();
        Merchant merchant = tx.get(Merchant.class, listing.merchantId());
        require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
        validation.requireSellerTypeAllowed(merchant.sellerType());
        var legacyAvailability = new ArrayList<LegacyAvailability>(1);
        CatalogView view = publicView(tx, listing, 0, legacyAvailability);
        require(view != null, CommonErrorCode.NOT_FOUND);
        var single = new ArrayList<CatalogView>(1);
        single.add(view);
        applyLegacyAvailability(tx, single, legacyAvailability);
        CatalogView hydrated = single.get(0);
        List<PickupPointView> pickupPoints = enabledPickupPoints(tx, listing.merchantId());
        if (hydrated instanceof WholesaleCatalogView wholesale) {
            return wholesale.withDetailAttachments(
                    pickupPoints, hydrateSiblingSkus(tx, listing, merchant, wholesale.spuId())).toMap();
        }
        return ((ClearanceCatalogView) hydrated).withPickupPoints(pickupPoints).toMap();
    }

    CatalogView publicView(
            ReadRepository tx, Listing listing, int rowIndex, List<LegacyAvailability> legacyAvailability) {
        if (listing.stateEnum() != ListingState.PUBLISHED || !runtime.settings().isSceneEnabled(listing.scene())) {
            return null;
        }
        var stock = tx.get(InventoryItem.class, listing.stockId());
        var merchant = tx.get(Merchant.class, listing.merchantId());
        if (merchant.stateEnum() != MerchantState.ACTIVE
                || !runtime.settings().isSellerTypeAllowed(merchant.sellerType())) {
            return null;
        }
        String displayName = tx.find(Storefront.class, listing.merchantId())
                .map(Storefront::shopName)
                .orElse(merchant.legalName());
        var base = new BaseCatalogFields(
                listing.id(),
                listing.scene(),
                listing.merchantId(),
                displayName,
                merchant.sellerType().name(),
                listing.version(),
                stock.available(),
                availabilityState(stock));
        if (listing.sceneEnum() == MarketScene.CLEARANCE) {
            return hydrateClearanceView(tx, listing, merchant, stock, base, rowIndex, legacyAvailability);
        }
        return hydrateWholesaleView(tx, listing, merchant, base);
    }

    void applyLegacyAvailability(
            ReadRepository tx, List<CatalogView> views, List<LegacyAvailability> candidates) {
        if (candidates.isEmpty()) {
            return;
        }
        var paused = LegacyStockReview.pausedStockIds(
                tx, candidates.stream().map(LegacyAvailability::stock).toList());
        for (var candidate : candidates) {
            if (paused.contains(candidate.stock().id())) {
                int idx = candidate.rowIndex();
                views.set(idx, views.get(idx).withPausedAvailability());
            }
        }
    }

    List<PickupPointView> enabledPickupPoints(ReadRepository tx, String merchantId) {
        var points = new ArrayList<PickupPointView>();
        String cursor = null;
        do {
            var page = tx.query(PickupPoint.class, new Repository.Query(null, merchantId, "ACTIVE", cursor, 100));
            for (var point : page) {
                if (!point.enabled()) {
                    continue;
                }
                points.add(new PickupPointView(
                        point.id(),
                        point.merchantId(),
                        point.name(),
                        point.address(),
                        point.contactPhone(),
                        point.businessHours()));
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return points;
    }

    static boolean dropshipSupplierActive(
            ReadRepository tx, String merchantId, FulfillmentMode fulfillmentMode, String supplierId) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return true;
        }
        return tx.find(Supplier.class, supplierId)
                .map(supplier -> supplier.merchantId().equals(merchantId) && supplier.active())
                .orElse(false);
    }

    private ClearanceCatalogView hydrateClearanceView(
            ReadRepository tx,
            Listing listing,
            Merchant merchant,
            InventoryItem stock,
            BaseCatalogFields base,
            int rowIndex,
            List<LegacyAvailability> legacyAvailability) {
        var lot = tx.get(ClearanceLot.class, listing.targetId());
        if (listing.contentVersion() != lot.version()
                || !runtime.now().isBefore(lot.expiresAt())
                || !merchant.categories().contains(lot.category())
                || !runtime.validation().categoryAllowed(tx, lot.category(), MarketScene.CLEARANCE.name())
                || !dropshipSupplierActive(tx, listing.merchantId(), lot.fulfillmentMode(), lot.supplierId())) {
            return null;
        }
        if (stock.legacySnapshot() && !stock.replenishable()) {
            legacyAvailability.add(new LegacyAvailability(stock, rowIndex));
        }
        return new ClearanceCatalogView(
                base,
                lot.title(),
                lot.category(),
                lot.saleMode(),
                lot.unitOrLotPriceCents(),
                lot.negotiable(),
                lot.disclosure(),
                lot.assets(),
                lot.deliveryMethods().stream().map(Enum::name).sorted().toList(),
                lot.deliveryFeeCents(),
                lot.fulfillmentMode().name(),
                lot.version(),
                lot.expiresAt(),
                null);
    }

    private WholesaleCatalogView hydrateWholesaleView(
            ReadRepository tx, Listing listing, Merchant merchant, BaseCatalogFields base) {
        var offer = tx.get(WholesaleOffer.class, listing.targetId());
        if (listing.contentVersion() != offer.version()
                || !merchant.categories().contains(offer.category())
                || !runtime.validation().categoryAllowed(tx, offer.category(), MarketScene.WHOLESALE.name())
                || !dropshipSupplierActive(tx, listing.merchantId(), offer.fulfillmentMode(), offer.supplierId())) {
            return null;
        }
        MixedBatchPolicy mixedPolicy = offer.mixedGroupId().isBlank()
                ? null
                : tx.get(MixedBatchPolicy.class, offer.mixedGroupId());
        return new WholesaleCatalogView(
                base,
                offer.title(),
                offer.category(),
                offer.spuId(),
                offer.skuCode(),
                offer.specs(),
                offer.unit(),
                offer.minOrderQty(),
                offer.purchaseStep(),
                offer.tiers(),
                offer.tiers().get(0).unitPriceCents(),
                offer.mixedGroupId(),
                mixedPolicy,
                offer.description(),
                offer.images(),
                offer.deliveryMethods().stream().map(Enum::name).sorted().toList(),
                offer.deliveryFeeCents(),
                offer.fulfillmentMode().name(),
                offer.version(),
                null,
                null);
    }

    private List<SiblingSkuView> hydrateSiblingSkus(
            CatalogReadRepository tx, Listing listing, Merchant merchant, String spuId) {
        List<String> siblingIds = loadSiblingIds(tx, listing.merchantId(), spuId);
        var siblingListings = tx.findAll(Listing.class, siblingIds);
        var targetIds = siblingListings.values().stream().map(Listing::targetId).toList();
        var stockIds = siblingListings.values().stream().map(Listing::stockId).toList();
        var offers = tx.findAll(WholesaleOffer.class, targetIds);
        var stocks = tx.findAll(InventoryItem.class, stockIds);
        var siblings = new ArrayList<SiblingSkuView>();
        for (String siblingId : siblingIds) {
            var siblingListing = siblingListings.get(siblingId);
            if (siblingListing == null) {
                continue;
            }
            var sibling = buildSiblingSkuView(
                    tx,
                    listing.merchantId(),
                    merchant,
                    siblingListing,
                    offers.get(siblingListing.targetId()),
                    stocks.get(siblingListing.stockId()));
            if (sibling != null) {
                siblings.add(sibling);
            }
        }
        siblings.sort(Comparator.comparing(SiblingSkuView::skuCode).thenComparing(SiblingSkuView::listingId));
        return siblings;
    }

    private List<String> loadSiblingIds(CatalogReadRepository tx, String merchantId, String spuId) {
        var siblingIds = new ArrayList<String>();
        String siblingCursor = null;
        while (siblingIds.size() < MAX_SIBLING_SKUS) {
            int batchLimit = Math.min(100, MAX_SIBLING_SKUS - siblingIds.size());
            var pageIds = tx.searchCatalogIds(new CatalogReadRepository.CatalogQuery(
                    MarketScene.WHOLESALE.name(),
                    null,
                    merchantId,
                    spuId,
                    null,
                    null,
                    runtime.now(),
                    siblingCursor,
                    batchLimit));
            siblingIds.addAll(pageIds);
            if (pageIds.size() < batchLimit) {
                break;
            }
            siblingCursor = pageIds.get(pageIds.size() - 1);
        }
        return siblingIds;
    }

    private SiblingSkuView buildSiblingSkuView(
            ReadRepository tx,
            String merchantId,
            Merchant merchant,
            Listing siblingListing,
            WholesaleOffer offer,
            InventoryItem stock) {
        if (offer == null
                || stock == null
                || siblingListing.stateEnum() != ListingState.PUBLISHED
                || siblingListing.contentVersion() != offer.version()) {
            return null;
        }
        if (!merchant.categories().contains(offer.category())
                || !runtime.validation().categoryAllowed(tx, offer.category(), MarketScene.WHOLESALE.name())
                || !dropshipSupplierActive(tx, merchantId, offer.fulfillmentMode(), offer.supplierId())) {
            return null;
        }
        return new SiblingSkuView(
                siblingListing.id(),
                offer.id(),
                offer.skuCode(),
                offer.title(),
                offer.specs(),
                offer.unit(),
                offer.minOrderQty(),
                offer.purchaseStep(),
                offer.tiers(),
                offer.tiers().get(0).unitPriceCents(),
                offer.mixedGroupId(),
                offer.fulfillmentMode().name(),
                offer.deliveryFeeCents(),
                stock.available(),
                availabilityState(stock));
    }

    private static String availabilityState(InventoryItem stock) {
        return stock.available() > 0
                ? AVAILABILITY_AVAILABLE
                : stock.reserved() > 0 ? AVAILABILITY_RESERVED : AVAILABILITY_SOLD_OUT;
    }
}
