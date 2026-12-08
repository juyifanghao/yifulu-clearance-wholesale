package com.yifulu.market.cases;

import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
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
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/** 公共目录单品/详情读模型组装、同款兄弟 SKU 聚合及批内快照只读缓存。 */
final class CatalogDetailHydrator {
    private static final int MAX_SIBLING_SKUS = 500;
    private static final String AVAILABILITY_AVAILABLE = "AVAILABLE";
    private static final String AVAILABILITY_RESERVED = "RESERVED";
    private static final String AVAILABILITY_SOLD_OUT = "SOLD_OUT";

    record LegacyAvailability(InventoryItem stock, int rowIndex) {}

    private record BaseCatalogFields(
            String id,
            String scene,
            String merchantId,
            String merchantName,
            String sellerType,
            long listingVersion,
            int available,
            String availability) {}

    /** Reuse shared lookup results only inside this batch and its existing read snapshot. */
    static final class PageFacts implements ReadRepository {
        private final ReadRepository source;
        private final Map<Class<?>, Map<String, Optional<? extends Aggregate>>> byType = new HashMap<>();

        PageFacts(ReadRepository source) {
            this.source = Objects.requireNonNull(source);
        }

        private static boolean isSharedType(Class<?> type) {
            return type == Merchant.class
                    || type == Storefront.class
                    || type == Category.class
                    || type == MixedBatchPolicy.class
                    || type == Supplier.class;
        }

        <T extends Aggregate> void putAllLoaded(
                Class<T> type, Collection<String> requestedIds, Map<String, T> loaded) {
            if (requestedIds == null || requestedIds.isEmpty()) {
                return;
            }
            var cache = byType.computeIfAbsent(type, ignored -> new HashMap<>());
            for (String id : requestedIds) {
                if (id != null && !id.isBlank()) {
                    cache.put(id, Optional.ofNullable(loaded.get(id)));
                }
            }
        }

        @Override
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            var cache = byType.get(type);
            if (cache != null && cache.containsKey(id)) {
                return cache.get(id).map(type::cast);
            }
            if (!isSharedType(type)) {
                return source.find(type, id);
            }
            return byType.computeIfAbsent(type, ignored -> new HashMap<>())
                    .computeIfAbsent(id, key -> source.find(type, key))
                    .map(type::cast);
        }

        @Override
        public <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
            if (ids == null || ids.isEmpty()) {
                return Map.of();
            }
            var missing = collectUncachedIds(type, ids);
            if (!missing.isEmpty()) {
                putAllLoaded(type, missing, source.findAll(type, missing));
            }
            return collectCachedMatches(type, ids);
        }

        private <T extends Aggregate> Set<String> collectUncachedIds(Class<T> type, Collection<String> ids) {
            var cache = byType.get(type);
            var missing = new LinkedHashSet<String>();
            for (String id : ids) {
                if (id != null && !id.isBlank() && (cache == null || !cache.containsKey(id))) {
                    missing.add(id);
                }
            }
            return missing;
        }

        private <T extends Aggregate> Map<String, T> collectCachedMatches(
                Class<T> type, Collection<String> ids) {
            var cache = byType.getOrDefault(type, Map.of());
            var out = new LinkedHashMap<String, T>();
            for (String id : ids) {
                if (id == null || id.isBlank() || out.containsKey(id)) {
                    continue;
                }
                var cached = cache.get(id);
                if (cached != null && cached.isPresent()) {
                    out.put(id, type.cast(cached.get()));
                }
            }
            return Collections.unmodifiableMap(out);
        }

        void clearBatchSnapshots() {
            byType.keySet().removeIf(type -> !isSharedType(type));
        }

        int cachedCount(Class<?> type) {
            var cache = byType.get(type);
            return cache == null ? 0 : cache.size();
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

    PageFacts newPageFacts(ReadRepository source) {
        return new PageFacts(source);
    }

    PageFacts prefetchCatalogPage(ReadRepository source, Collection<String> listingIds) {
        PageFacts pageFacts = source instanceof PageFacts existing ? existing : new PageFacts(source);
        if (listingIds == null || listingIds.isEmpty()) {
            return pageFacts;
        }
        var listings = pageFacts.findAll(Listing.class, listingIds);
        var activeListings = filterPublishedSceneEnabled(listings.values());
        if (activeListings.isEmpty()) {
            return pageFacts;
        }
        var stockIds = new LinkedHashSet<String>();
        var merchantIds = new LinkedHashSet<String>();
        for (var listing : activeListings) {
            stockIds.add(listing.stockId());
            merchantIds.add(listing.merchantId());
        }
        pageFacts.findAll(InventoryItem.class, stockIds);
        var merchants = pageFacts.findAll(Merchant.class, merchantIds);
        prefetchActiveMerchantTargets(pageFacts, activeListings, merchants);
        return pageFacts;
    }

    private List<Listing> filterPublishedSceneEnabled(Collection<Listing> listings) {
        var active = new ArrayList<Listing>(listings.size());
        for (var listing : listings) {
            if (listing.stateEnum() == ListingState.PUBLISHED
                    && runtime.settings().isSceneEnabled(listing.scene())) {
                active.add(listing);
            }
        }
        return active;
    }

    private void prefetchActiveMerchantTargets(
            PageFacts pageFacts, List<Listing> activeListings, Map<String, Merchant> merchants) {
        var activeMerchantIds = new LinkedHashSet<String>();
        var wholesaleIds = new LinkedHashSet<String>();
        var clearanceIds = new LinkedHashSet<String>();
        for (var listing : activeListings) {
            var merchant = merchants.get(listing.merchantId());
            if (merchant == null
                    || merchant.stateEnum() != MerchantState.ACTIVE
                    || !runtime.settings().isSellerTypeAllowed(merchant.sellerType())) {
                continue;
            }
            activeMerchantIds.add(merchant.id());
            if (listing.sceneEnum() == MarketScene.CLEARANCE) {
                clearanceIds.add(listing.targetId());
            } else {
                wholesaleIds.add(listing.targetId());
            }
        }
        pageFacts.findAll(Storefront.class, activeMerchantIds);
        var offers = pageFacts.findAll(WholesaleOffer.class, wholesaleIds);
        var lots = pageFacts.findAll(ClearanceLot.class, clearanceIds);
        prefetchTargetDependencies(pageFacts, offers.values(), lots.values());
    }

    private void prefetchTargetDependencies(
            PageFacts pageFacts, Collection<WholesaleOffer> offers, Collection<ClearanceLot> lots) {
        var categories = new LinkedHashSet<String>();
        var mixedGroupIds = new LinkedHashSet<String>();
        var supplierIds = new LinkedHashSet<String>();
        for (var offer : offers) {
            addStrippedIfPresent(categories, offer.category());
            if (!offer.mixedGroupId().isBlank()) {
                mixedGroupIds.add(offer.mixedGroupId());
            }
            if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !offer.supplierId().isBlank()) {
                supplierIds.add(offer.supplierId());
            }
        }
        for (var lot : lots) {
            addStrippedIfPresent(categories, lot.category());
            if (lot.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !lot.supplierId().isBlank()) {
                supplierIds.add(lot.supplierId());
            }
        }
        prefetchCategoryHierarchy(pageFacts, categories);
        pageFacts.findAll(MixedBatchPolicy.class, mixedGroupIds);
        pageFacts.findAll(Supplier.class, supplierIds);
    }

    private void prefetchCategoryHierarchy(PageFacts pageFacts, Set<String> initialCategories) {
        var visited = new HashSet<String>();
        Set<String> pending = initialCategories;
        while (!pending.isEmpty()) {
            visited.addAll(pending);
            var loaded = pageFacts.findAll(Category.class, pending);
            var nextPending = new LinkedHashSet<String>();
            for (var category : loaded.values()) {
                String parent = category.parentCode();
                if (parent != null && !parent.isBlank() && !visited.contains(parent.strip())) {
                    nextPending.add(parent.strip());
                }
            }
            pending = nextPending;
        }
    }

    private static void addStrippedIfPresent(Set<String> target, String value) {
        if (value != null && !value.isBlank()) {
            target.add(value.strip());
        }
    }

    CatalogItemView hydrateDetail(CatalogReadRepository tx, String id) {
        Listing listing = tx.get(Listing.class, id);
        CommandValidation validation = runtime.validation();
        validation.requireSceneEnabled(listing.scene());
        listing.purchasable();
        Merchant merchant = tx.get(Merchant.class, listing.merchantId());
        require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
        validation.requireSellerTypeAllowed(merchant.sellerType());
        var legacyAvailability = new ArrayList<LegacyAvailability>(1);
        CatalogItemView view = publicView(tx, listing, 0, legacyAvailability);
        require(view != null, CommonErrorCode.NOT_FOUND);
        var single = new ArrayList<CatalogItemView>(1);
        single.add(view);
        applyLegacyAvailability(tx, single, legacyAvailability);
        CatalogItemView hydrated = single.get(0);
        List<CatalogQueryService.PickupPointView> pickupPoints = enabledPickupPoints(tx, listing.merchantId());
        if (hydrated instanceof CatalogItemView.WholesaleView wholesale) {
            return wholesale.withDetailAttachments(
                    pickupPoints, hydrateSiblingSkus(tx, listing, merchant, wholesale.spuId()));
        }
        return ((CatalogItemView.ClearanceView) hydrated).withPickupPoints(pickupPoints);
    }

    CatalogItemView publicView(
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
        return hydrateWholesaleView(tx, listing, merchant, stock, base);
    }

    void applyLegacyAvailability(
            ReadRepository tx, List<CatalogItemView> views, List<LegacyAvailability> candidates) {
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

    List<CatalogQueryService.PickupPointView> enabledPickupPoints(ReadRepository tx, String merchantId) {
        var points = new ArrayList<CatalogQueryService.PickupPointView>();
        String cursor = null;
        do {
            var page = tx.query(PickupPoint.class, new Repository.Query(null, merchantId, "ACTIVE", cursor, 500));
            for (var point : page) {
                if (!point.enabled()) {
                    continue;
                }
                points.add(new CatalogQueryService.PickupPointView(
                        point.id(),
                        point.merchantId(),
                        point.name(),
                        point.address(),
                        point.contactPhone(),
                        point.businessHours()));
            }
            cursor = page.size() == 500 ? page.get(page.size() - 1).id() : null;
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

    private CatalogItemView.ClearanceSummaryView hydrateClearanceView(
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
        var publicAssets = lot.assets().stream()
                .map(asset -> new CatalogItemView.PublicAssetView(asset.name(), asset.quantity(), asset.unit()))
                .toList();
        return new CatalogItemView.ClearanceSummaryView(
                base.id(),
                base.scene(),
                base.merchantId(),
                base.merchantName(),
                base.sellerType(),
                base.listingVersion(),
                base.available(),
                base.availability(),
                lot.title(),
                lot.category(),
                lot.saleMode(),
                lot.unitOrLotPriceCents(),
                lot.negotiable(),
                lot.disclosure(),
                publicAssets,
                lot.deliveryMethods().stream().map(Enum::name).sorted().toList(),
                lot.deliveryFeeCents(),
                lot.fulfillmentMode().name(),
                lot.version(),
                lot.expiresAt());
    }

    private CatalogItemView.WholesaleView hydrateWholesaleView(
            ReadRepository tx, Listing listing, Merchant merchant, InventoryItem stock, BaseCatalogFields base) {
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
        String availability = wholesaleAvailabilityState(stock, offer, mixedPolicy);
        var deliveryMethods = offer.deliveryMethods().stream().map(Enum::name).sorted().toList();
        long basePriceCents = offer.tiers().get(0).unitPriceCents();
        var summary = new CatalogItemView.WholesaleSummaryView(
                base.id(),
                base.scene(),
                base.merchantId(),
                base.merchantName(),
                base.sellerType(),
                base.listingVersion(),
                base.available(),
                availability,
                offer.title(),
                offer.category(),
                offer.spuId(),
                offer.skuCode(),
                offer.specs(),
                offer.unit(),
                offer.minOrderQty(),
                offer.purchaseStep(),
                offer.tiers(),
                basePriceCents,
                offer.mixedGroupId(),
                offer.description(),
                offer.images(),
                deliveryMethods,
                offer.deliveryFeeCents(),
                offer.fulfillmentMode().name(),
                offer.version());
        if (mixedPolicy == null) {
            return summary;
        }
        return summary.withMixedPolicy(mixedPolicy);
    }

    private List<CatalogItemView.SiblingSkuView> hydrateSiblingSkus(
            CatalogReadRepository tx, Listing listing, Merchant merchant, String spuId) {
        List<String> siblingIds = loadSiblingIds(tx, listing.merchantId(), spuId);
        var siblingListings = tx.findAll(Listing.class, siblingIds);
        var targetIds = siblingListings.values().stream().map(Listing::targetId).toList();
        var stockIds = siblingListings.values().stream().map(Listing::stockId).toList();
        var offers = tx.findAll(WholesaleOffer.class, targetIds);
        var stocks = tx.findAll(InventoryItem.class, stockIds);
        var mixedGroupIds = offers.values().stream()
                .map(WholesaleOffer::mixedGroupId)
                .filter(id -> id != null && !id.isBlank())
                .distinct()
                .toList();
        Map<String, MixedBatchPolicy> mixedPolicies = mixedGroupIds.isEmpty()
                ? Map.of()
                : tx.findAll(MixedBatchPolicy.class, mixedGroupIds);
        var siblings = new ArrayList<CatalogItemView.SiblingSkuView>();
        for (String siblingId : siblingIds) {
            var siblingListing = siblingListings.get(siblingId);
            if (siblingListing == null) {
                continue;
            }
            var offer = offers.get(siblingListing.targetId());
            MixedBatchPolicy mixedPolicy = offer == null || offer.mixedGroupId().isBlank()
                    ? null
                    : mixedPolicies.get(offer.mixedGroupId());
            var sibling = buildSiblingSkuView(
                    tx,
                    listing.merchantId(),
                    merchant,
                    siblingListing,
                    offer,
                    stocks.get(siblingListing.stockId()),
                    mixedPolicy);
            if (sibling != null) {
                siblings.add(sibling);
            }
        }
        siblings.sort(Comparator.comparing(CatalogItemView.SiblingSkuView::skuCode)
                .thenComparing(CatalogItemView.SiblingSkuView::listingId));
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

    private CatalogItemView.SiblingSkuView buildSiblingSkuView(
            ReadRepository tx,
            String merchantId,
            Merchant merchant,
            Listing siblingListing,
            WholesaleOffer offer,
            InventoryItem stock,
            MixedBatchPolicy mixedPolicy) {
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
        return new CatalogItemView.SiblingSkuView(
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
                wholesaleAvailabilityState(stock, offer, mixedPolicy));
    }

    private static String wholesaleAvailabilityState(
            InventoryItem stock, WholesaleOffer offer, MixedBatchPolicy policy) {
        boolean waiveMinimum = !offer.mixedGroupId().isBlank()
                && policy != null
                && policy.enabled()
                && policy.merchantId().equals(offer.merchantId())
                && policy.waiveSkuMinimum()
                && (!policy.thresholdTypeEnum().isQuantity()
                        || policy.quantityUnit().equals(offer.unit()));
        int effectiveMinQty = waiveMinimum
                ? Math.max(1, offer.purchaseStep())
                : Math.max(1, offer.minOrderQty());
        if (stock.available() >= effectiveMinQty) {
            return AVAILABILITY_AVAILABLE;
        }
        return stock.reserved() > 0 ? AVAILABILITY_RESERVED : AVAILABILITY_SOLD_OUT;
    }

    private static String availabilityState(InventoryItem stock) {
        return stock.available() > 0
                ? AVAILABILITY_AVAILABLE
                : stock.reserved() > 0 ? AVAILABILITY_RESERVED : AVAILABILITY_SOLD_OUT;
    }
}
