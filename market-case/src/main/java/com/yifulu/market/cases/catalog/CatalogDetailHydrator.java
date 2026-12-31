package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import static com.yifulu.market.types.BusinessException.require;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.valobj.ClearanceSaleMode;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.catalog.model.valobj.PackagingRule;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.trade.model.valobj.FreightMode;
import com.yifulu.market.domain.trade.model.valobj.FreightPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.domain.wholesale.model.valobj.SamplePolicy;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.text.Collator;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 公共目录单品/详情读模型组装、同款兄弟 SKU 聚合及批内快照只读缓存。 */
public final class CatalogDetailHydrator {
    private static final int MAX_SIBLING_SKUS = 500;
    private static final String AVAILABILITY_AVAILABLE = "AVAILABLE";
    private static final String AVAILABILITY_RESERVED = "RESERVED";
    private static final String AVAILABILITY_SOLD_OUT = "SOLD_OUT";
    private static final Pattern EXPLICIT_HAO_NUMBER = Pattern.compile(
            "(?:(?<!\\d)(\\d{1,3})|([一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九]))号");
    private static final Pattern DI_ORDINAL_NUMBER = Pattern.compile(
            "第(?:(?<!\\d)(\\d{1,3})(?!\\d)|([一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九]))");
    private static final Pattern ARABIC_NUMBER = Pattern.compile("(?<!\\d)(\\d{1,3})(?!\\d)");
    private static final Pattern CHINESE_UNIT_OR_PREFIX_NUMBER = Pattern.compile(
            "(?:^([一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])|([一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])(?=[期区仓店点馆楼门栋座]))");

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
    public static final class PageFacts implements ReadRepository {
        private final ReadRepository source;
        private final Map<Class<?>, Map<String, Optional<? extends Aggregate>>> byType = new HashMap<>();

        public PageFacts(ReadRepository source) {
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

        public void clearBatchSnapshots() {
            byType.keySet().removeIf(type -> !isSharedType(type));
        }

        public int cachedCount(Class<?> type) {
            var cache = byType.get(type);
            return cache == null ? 0 : cache.size();
        }

        @Override
        public <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query) {
            return source.query(type, query);
        }
    }

    private final ReadOnlyCaseRuntime runtime;

    public CatalogDetailHydrator(CaseSupport caseSupport) {
        this((ReadOnlyCaseRuntime) caseSupport);
    }

    public CatalogDetailHydrator(ReadOnlyCaseRuntime runtime) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    public PageFacts newPageFacts(ReadRepository source) {
        return new PageFacts(source);
    }

    public PageFacts prefetchCatalogPage(ReadRepository source, Collection<String> itemIds) {
        PageFacts pageFacts = source instanceof PageFacts existing ? existing : new PageFacts(source);
        if (itemIds == null || itemIds.isEmpty()) {
            return pageFacts;
        }
        var loadedOffers = pageFacts.findAll(WholesaleOffer.class, itemIds);
        var remainingIds = new ArrayList<String>();
        for (String id : itemIds) {
            if (id != null && !id.isBlank() && !loadedOffers.containsKey(id)) {
                remainingIds.add(id);
            }
        }
        var loadedLots = remainingIds.isEmpty()
                ? Map.<String, ClearanceLot>of()
                : pageFacts.findAll(ClearanceLot.class, remainingIds);

        var activeOffers = new ArrayList<WholesaleOffer>();
        if (runtime.settings().isSceneEnabled(MarketScene.WHOLESALE.name())) {
            for (var offer : loadedOffers.values()) {
                if (offer.reviewState() == ListingState.PUBLISHED) {
                    activeOffers.add(offer);
                }
            }
        }
        var activeLots = new ArrayList<ClearanceLot>();
        if (runtime.settings().isSceneEnabled(MarketScene.CLEARANCE.name())) {
            for (var lot : loadedLots.values()) {
                if (lot.reviewState() == ListingState.PUBLISHED) {
                    activeLots.add(lot);
                }
            }
        }
        if (activeOffers.isEmpty() && activeLots.isEmpty()) {
            return pageFacts;
        }
        var stockIds = new LinkedHashSet<String>();
        var merchantIds = new LinkedHashSet<String>();
        for (var offer : activeOffers) {
            stockIds.add(offer.stockId());
            merchantIds.add(offer.merchantId());
        }
        for (var lot : activeLots) {
            stockIds.add(lot.stockId());
            merchantIds.add(lot.merchantId());
        }
        pageFacts.findAll(InventoryItem.class, stockIds);
        var merchants = pageFacts.findAll(Merchant.class, merchantIds);
        prefetchActiveMerchantDependencies(pageFacts, activeOffers, activeLots, merchants);
        return pageFacts;
    }

    private void prefetchActiveMerchantDependencies(
            PageFacts pageFacts,
            List<WholesaleOffer> activeOffers,
            List<ClearanceLot> activeLots,
            Map<String, Merchant> merchants) {
        var activeMerchantIds = new LinkedHashSet<String>();
        var eligibleOffers = new ArrayList<WholesaleOffer>();
        for (var offer : activeOffers) {
            var merchant = merchants.get(offer.merchantId());
            if (isMerchantPubliclyVisible(merchant)) {
                activeMerchantIds.add(merchant.id());
                eligibleOffers.add(offer);
            }
        }
        var eligibleLots = new ArrayList<ClearanceLot>();
        for (var lot : activeLots) {
            var merchant = merchants.get(lot.merchantId());
            if (isMerchantPubliclyVisible(merchant)) {
                activeMerchantIds.add(merchant.id());
                eligibleLots.add(lot);
            }
        }
        pageFacts.findAll(Storefront.class, activeMerchantIds);
        prefetchTargetDependencies(pageFacts, eligibleOffers, eligibleLots);
    }

    private boolean isMerchantPubliclyVisible(Merchant merchant) {
        return merchant != null
                && merchant.stateEnum() == MerchantState.ACTIVE
                && runtime.settings().isSellerTypeAllowed(merchant.sellerType());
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

    public static void prefetchCategoryHierarchy(PageFacts pageFacts, Set<String> initialCategories) {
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

    public CatalogItemView hydrateDetail(CatalogReadRepository tx, String id) {
        Aggregate target = ListingLifecycleCases.resolveListingTarget(tx, id);
        CommandValidation validation = runtime.validation();
        boolean clearanceScene = target instanceof ClearanceLot;
        String scene = clearanceScene ? MarketScene.CLEARANCE.name() : MarketScene.WHOLESALE.name();
        validation.requireSceneEnabled(scene);
        if (clearanceScene) {
            ((ClearanceLot) target).purchasable();
        } else {
            ((WholesaleOffer) target).purchasable();
        }
        Merchant merchant = tx.get(Merchant.class, target.merchantId());
        require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
        validation.requireSellerTypeAllowed(merchant.sellerType());
        CatalogItemView hydrated = clearanceScene
                ? publicViewWithMerchant(tx, (ClearanceLot) target, merchant)
                : publicViewWithMerchant(tx, (WholesaleOffer) target, merchant);
        require(hydrated != null, CommonErrorCode.NOT_FOUND);
        boolean supportsPickup = clearanceScene
                ? ((ClearanceLot) target).deliveryMethods().contains(DeliveryMethod.PICKUP)
                : ((WholesaleOffer) target).deliveryMethods().contains(DeliveryMethod.PICKUP);
        List<CatalogQueryService.PickupPointView> pickupPoints = supportsPickup
                ? enabledPickupPoints(tx, target.merchantId())
                : List.of();
        if (hydrated instanceof CatalogItemView.WholesaleView wholesale) {
            return wholesale.withDetailAttachments(
                    pickupPoints, hydrateSiblingSkus(tx, (WholesaleOffer) target, merchant));
        }
        ClearanceLot lot = (ClearanceLot) target;
        List<CatalogQueryService.PickupPointView> lotPickupPoints = filterPickupPointsForClearance(lot, pickupPoints);
        return ((CatalogItemView.ClearanceView) hydrated).withPickupPoints(lotPickupPoints);
    }

    private static List<CatalogQueryService.PickupPointView> filterPickupPointsForClearance(
            ClearanceLot lot, List<CatalogQueryService.PickupPointView> allPoints) {
        if (allPoints.isEmpty()) {
            return allPoints;
        }
        if (lot.allowedPickupPointIds() != null && !lot.allowedPickupPointIds().isEmpty()) {
            var allowedSet = new HashSet<>(lot.allowedPickupPointIds());
            return allPoints.stream().filter(p -> allowedSet.contains(p.id())).toList();
        }
        if (lot.isTakeAll()) {
            return allPoints.stream().filter(CatalogQueryService.PickupPointView::supportsHeavyClearance).toList();
        }
        return allPoints;
    }

    public CatalogItemView publicView(ReadRepository tx, String id) {
        var offer = tx.find(WholesaleOffer.class, id);
        if (offer.isPresent()) {
            return publicView(tx, offer.get());
        }
        var lot = tx.find(ClearanceLot.class, id);
        if (lot.isPresent()) {
            return publicView(tx, lot.get());
        }
        throw new BusinessException(CommonErrorCode.NOT_FOUND);
    }

    public CatalogItemView publicView(ReadRepository tx, ClearanceLot lot) {
        if (lot.reviewState() != ListingState.PUBLISHED
                || !runtime.settings().isSceneEnabled(MarketScene.CLEARANCE.name())) {
            return null;
        }
        var merchant = tx.get(Merchant.class, lot.merchantId());
        return publicViewWithMerchant(tx, lot, merchant);
    }

    private CatalogItemView publicViewWithMerchant(ReadRepository tx, ClearanceLot lot, Merchant merchant) {
        if (lot.reviewState() != ListingState.PUBLISHED
                || !runtime.settings().isSceneEnabled(MarketScene.CLEARANCE.name())) {
            return null;
        }
        var stock = tx.get(InventoryItem.class, lot.stockId());
        if (!isMerchantPubliclyVisible(merchant)) {
            return null;
        }
        Storefront storefront = tx.find(Storefront.class, lot.merchantId()).orElse(null);
        String displayName = storefront != null ? storefront.shopName() : merchant.legalName();
        var base = new BaseCatalogFields(
                lot.id(),
                MarketScene.CLEARANCE.name(),
                lot.merchantId(),
                displayName,
                merchant.sellerType().name(),
                lot.version(),
                stock.available(),
                availabilityState(stock));
        return hydrateClearanceView(tx, lot, merchant, storefront, base);
    }

    public CatalogItemView publicView(ReadRepository tx, WholesaleOffer offer) {
        if (offer.reviewState() != ListingState.PUBLISHED
                || !runtime.settings().isSceneEnabled(MarketScene.WHOLESALE.name())) {
            return null;
        }
        var merchant = tx.get(Merchant.class, offer.merchantId());
        return publicViewWithMerchant(tx, offer, merchant);
    }

    private CatalogItemView publicViewWithMerchant(ReadRepository tx, WholesaleOffer offer, Merchant merchant) {
        if (offer.reviewState() != ListingState.PUBLISHED
                || !runtime.settings().isSceneEnabled(MarketScene.WHOLESALE.name())) {
            return null;
        }
        var stock = tx.get(InventoryItem.class, offer.stockId());
        if (!isMerchantPubliclyVisible(merchant)) {
            return null;
        }
        Storefront storefront = tx.find(Storefront.class, offer.merchantId()).orElse(null);
        String displayName = storefront != null ? storefront.shopName() : merchant.legalName();
        var base = new BaseCatalogFields(
                offer.id(),
                MarketScene.WHOLESALE.name(),
                offer.merchantId(),
                displayName,
                merchant.sellerType().name(),
                offer.version(),
                stock.available(),
                availabilityState(stock));
        return hydrateWholesaleView(tx, offer, merchant, storefront, stock, base);
    }

    public List<CatalogQueryService.PickupPointView> enabledPickupPoints(ReadRepository tx, String merchantId) {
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
                        point.businessHours(),
                        point.supportsHeavyClearance()));
            }
            cursor = page.size() == 500 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        if (points.size() > 1) {
            Collator collator = Collator.getInstance(Locale.CHINA);
            points.sort(Comparator
                    .comparingInt(
                            (CatalogQueryService.PickupPointView point) -> extractPickupPointOrdinal(point.name()))
                    .thenComparing(point -> point.name() == null ? "" : point.name(), collator)
                    .thenComparing(point -> point.name() == null ? "" : point.name())
                    .thenComparing(point -> point.id() == null ? "" : point.id()));
        }
        return points;
    }

    static int extractPickupPointOrdinal(String rawName) {
        if (rawName == null || rawName.isBlank()) {
            return Integer.MAX_VALUE;
        }
        String name = rawName.strip();
        int explicit = matchOrdinal(EXPLICIT_HAO_NUMBER.matcher(name));
        if (explicit > 0) {
            return explicit;
        }
        int di = matchOrdinal(DI_ORDINAL_NUMBER.matcher(name));
        if (di > 0) {
            return di;
        }
        Matcher arabic = ARABIC_NUMBER.matcher(name);
        while (arabic.find()) {
            int parsed = parseArabicOrdinal(arabic.group(1));
            if (parsed > 0) {
                return parsed;
            }
        }
        Matcher chinese = CHINESE_UNIT_OR_PREFIX_NUMBER.matcher(name);
        while (chinese.find()) {
            String token = chinese.group(1) != null ? chinese.group(1) : chinese.group(2);
            int parsed = parseChineseOrdinal(token);
            if (parsed > 0) {
                return parsed;
            }
        }
        return Integer.MAX_VALUE;
    }

    private static int matchOrdinal(Matcher matcher) {
        while (matcher.find()) {
            int parsed = matcher.group(1) != null
                    ? parseArabicOrdinal(matcher.group(1))
                    : parseChineseOrdinal(matcher.group(2));
            if (parsed > 0) {
                return parsed;
            }
        }
        return -1;
    }

    private static int parseArabicOrdinal(String token) {
        int parsed = Integer.parseInt(token);
        return (parsed >= 1 && parsed <= 999) ? parsed : -1;
    }

    private static int parseChineseOrdinal(String token) {
        if (token == null || token.isEmpty()) {
            return -1;
        }
        int tenIdx = token.indexOf('十');
        if (tenIdx < 0) {
            return token.length() == 1 ? chineseDigit(token.charAt(0)) : -1;
        }
        int tens = tenIdx == 0 ? 1 : (tenIdx == 1 ? chineseDigit(token.charAt(0)) : -1);
        if (tens <= 0) {
            return -1;
        }
        int ones;
        if (tenIdx == token.length() - 1) {
            ones = 0;
        } else if (tenIdx == token.length() - 2) {
            ones = chineseDigit(token.charAt(tenIdx + 1));
            if (ones <= 0) {
                return -1;
            }
        } else {
            return -1;
        }
        return tens * 10 + ones;
    }

    private static int chineseDigit(char ch) {
        return switch (ch) {
            case '一' -> 1;
            case '二' -> 2;
            case '三' -> 3;
            case '四' -> 4;
            case '五' -> 5;
            case '六' -> 6;
            case '七' -> 7;
            case '八' -> 8;
            case '九' -> 9;
            default -> -1;
        };
    }

    public static boolean dropshipSupplierActive(
            ReadRepository tx, String merchantId, FulfillmentMode fulfillmentMode, String supplierId) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return true;
        }
        return tx.find(Supplier.class, supplierId)
                .map(supplier -> supplier.merchantId().equals(merchantId) && supplier.active())
                .orElse(false);
    }

    private static boolean dropshipSupplierActive(
            Map<String, Supplier> prefetchedSuppliers,
            String merchantId,
            FulfillmentMode fulfillmentMode,
            String supplierId) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return true;
        }
        Supplier supplier = (prefetchedSuppliers == null || supplierId == null)
                ? null
                : prefetchedSuppliers.get(supplierId);
        return supplier != null && supplier.merchantId().equals(merchantId) && supplier.active();
    }

    private static FreightPolicy resolvePublicFreightPolicy(
            Storefront storefront, String listingId, long fallbackFixedFeeCents) {
        if (storefront == null || storefront.freightConfig() == null || storefront.freightConfig().isEmpty()) {
            return null;
        }
        return storefront.freightConfig().resolveForListing(listingId, fallbackFixedFeeCents);
    }

    private static long resolveDisplayDeliveryFeeCents(long fallbackFixedFeeCents, FreightPolicy resolvedPolicy) {
        if (resolvedPolicy == null) {
            return fallbackFixedFeeCents;
        }
        return switch (resolvedPolicy.mode()) {
            case FIXED -> resolvedPolicy.fixedFeeCents() == null
                    ? fallbackFixedFeeCents
                    : resolvedPolicy.fixedFeeCents();
            case FREE, FREIGHT_COLLECT, NEGOTIATED_FREIGHT -> 0L;
            case PER_UNIT, BY_WEIGHT -> resolvedPolicy.firstFeeCents() == null
                    ? fallbackFixedFeeCents
                    : resolvedPolicy.firstFeeCents();
        };
    }

    private CatalogItemView.ClearanceSummaryView hydrateClearanceView(
            ReadRepository tx,
            ClearanceLot lot,
            Merchant merchant,
            Storefront storefront,
            BaseCatalogFields base) {
        if (!runtime.now().isBefore(lot.expiresAt())
                || !merchant.categories().contains(lot.category())
                || !runtime.validation().categoryAllowed(tx, lot.category(), MarketScene.CLEARANCE.name())
                || !dropshipSupplierActive(tx, lot.merchantId(), lot.fulfillmentMode(), lot.supplierId())) {
            return null;
        }
        var publicAssets = lot.assets().stream()
                .map(asset -> new CatalogItemView.PublicAssetView(
                        asset.name(), asset.quantity(), asset.unit(), asset.assetRef(), asset.allocatedPriceCents()))
                .toList();
        String unit = resolveClearanceUnit(lot);
        long priceCents = lot.unitOrLotPriceCents();
        PackagingRule packaging = lot.packagingRule();
        boolean supportsSingleUnit = ClearanceSaleMode.PIECE.name().equals(lot.saleMode());
        FreightPolicy freightPolicy = resolvePublicFreightPolicy(storefront, lot.id(), lot.deliveryFeeCents());
        long displayDeliveryFeeCents = resolveDisplayDeliveryFeeCents(lot.deliveryFeeCents(), freightPolicy);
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
                unit,
                packaging.baseUnit(),
                packaging.unitsPerPackage(),
                packaging.packagingSpecText(),
                packaging.referenceBaseUnitPriceText(priceCents),
                supportsSingleUnit,
                false,
                false,
                true,
                priceCents,
                priceCents,
                lot.negotiable(),
                lot.disclosure(),
                publicAssets,
                lot.deliveryMethods().stream().map(Enum::name).sorted().toList(),
                displayDeliveryFeeCents,
                freightPolicy,
                lot.fulfillmentMode().name(),
                lot.version(),
                lot.expiresAt());
    }

    private CatalogItemView.WholesaleView hydrateWholesaleView(
            ReadRepository tx,
            WholesaleOffer offer,
            Merchant merchant,
            Storefront storefront,
            InventoryItem stock,
            BaseCatalogFields base) {
        if (!merchant.categories().contains(offer.category())
                || !runtime.validation().categoryAllowed(tx, offer.category(), MarketScene.WHOLESALE.name())
                || !dropshipSupplierActive(tx, offer.merchantId(), offer.fulfillmentMode(), offer.supplierId())) {
            return null;
        }
        MixedBatchPolicy mixedPolicy = offer.mixedGroupId().isBlank()
                ? null
                : tx.get(MixedBatchPolicy.class, offer.mixedGroupId());
        boolean mixedMoqWaivable = isMixedMoqWaivable(offer, mixedPolicy);
        boolean supportsMixedBatch = isMixedBatchSupported(offer, mixedPolicy);
        String availability = wholesaleAvailabilityState(stock, offer, mixedMoqWaivable);
        var deliveryMethods = offer.deliveryMethods().stream().map(Enum::name).sorted().toList();
        long moqUnitPriceCents = offer.tierPrice(offer.minOrderQty());
        long minPurchaseTotalCents = Math.multiplyExact(moqUnitPriceCents, (long) offer.minOrderQty());
        long lowestUnitPriceCents = offer.tiers().get(offer.tiers().size() - 1).unitPriceCents();
        PackagingRule packaging = offer.packagingRule();
        SamplePolicy sample = offer.samplePolicy();
        FreightPolicy freightPolicy = resolvePublicFreightPolicy(storefront, offer.id(), offer.deliveryFeeCents());
        long displayDeliveryFeeCents = resolveDisplayDeliveryFeeCents(offer.deliveryFeeCents(), freightPolicy);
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
                packaging.baseUnit(),
                packaging.unitsPerPackage(),
                packaging.packagingSpecText(),
                packaging.referenceBaseUnitPriceText(moqUnitPriceCents),
                offer.minOrderQty() == 1,
                sample != null,
                sample == null ? null : sample.sampleUnitPriceCents(),
                sample == null ? null : sample.maxSampleQty(),
                supportsMixedBatch,
                false,
                offer.minOrderQty(),
                offer.purchaseStep(),
                offer.tiers(),
                moqUnitPriceCents,
                moqUnitPriceCents,
                minPurchaseTotalCents,
                lowestUnitPriceCents,
                mixedMoqWaivable,
                offer.mixedGroupId(),
                offer.description(),
                offer.images(),
                deliveryMethods,
                displayDeliveryFeeCents,
                freightPolicy,
                offer.fulfillmentMode().name(),
                offer.version());
        if (mixedPolicy == null) {
            return summary;
        }
        return summary.withMixedPolicy(mixedPolicy);
    }

    private List<CatalogItemView.SiblingSkuView> hydrateSiblingSkus(
            CatalogReadRepository tx, WholesaleOffer currentOffer, Merchant merchant) {
        List<String> siblingIds = loadSiblingIds(tx, currentOffer.merchantId(), currentOffer.spuId());
        var offers = tx.findAll(WholesaleOffer.class, siblingIds);
        var stockIds = new LinkedHashSet<String>();
        var mixedGroupIds = new LinkedHashSet<String>();
        var categoryCodes = new LinkedHashSet<String>();
        var supplierIds = new LinkedHashSet<String>();
        for (WholesaleOffer offer : offers.values()) {
            stockIds.add(offer.stockId());
            if (!offer.mixedGroupId().isBlank()) {
                mixedGroupIds.add(offer.mixedGroupId());
            }
            addStrippedIfPresent(categoryCodes, offer.category());
            if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP && !offer.supplierId().isBlank()) {
                supplierIds.add(offer.supplierId());
            }
        }
        var stocks = stockIds.isEmpty() ? Map.<String, InventoryItem>of() : tx.findAll(InventoryItem.class, stockIds);
        Map<String, MixedBatchPolicy> mixedPolicies = mixedGroupIds.isEmpty()
                ? Map.of()
                : tx.findAll(MixedBatchPolicy.class, mixedGroupIds);
        Map<String, Category> categories = CommandValidation.prefetchCategoryHierarchy(tx, categoryCodes);
        Map<String, Supplier> suppliers = supplierIds.isEmpty()
                ? Map.of()
                : tx.findAll(Supplier.class, supplierIds);
        var siblings = new ArrayList<CatalogItemView.SiblingSkuView>();
        for (String siblingId : siblingIds) {
            var offer = offers.get(siblingId);
            if (offer == null) {
                continue;
            }
            MixedBatchPolicy mixedPolicy = offer.mixedGroupId().isBlank()
                    ? null
                    : mixedPolicies.get(offer.mixedGroupId());
            var sibling = buildSiblingSkuView(
                    currentOffer.merchantId(),
                    merchant,
                    offer,
                    stocks.get(offer.stockId()),
                    mixedPolicy,
                    categories,
                    suppliers);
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
            String merchantId,
            Merchant merchant,
            WholesaleOffer offer,
            InventoryItem stock,
            MixedBatchPolicy mixedPolicy,
            Map<String, Category> prefetchedCategories,
            Map<String, Supplier> prefetchedSuppliers) {
        if (offer == null
                || stock == null
                || offer.reviewState() != ListingState.PUBLISHED) {
            return null;
        }
        if (!merchant.categories().contains(offer.category())
                || !runtime.validation().categoryAllowed(prefetchedCategories, offer.category(),
                        MarketScene.WHOLESALE.name())
                || !dropshipSupplierActive(prefetchedSuppliers, merchantId, offer.fulfillmentMode(),
                        offer.supplierId())) {
            return null;
        }
        boolean mixedMoqWaivable = isMixedMoqWaivable(offer, mixedPolicy);
        boolean supportsMixedBatch = isMixedBatchSupported(offer, mixedPolicy);
        long moqUnitPriceCents = offer.tierPrice(offer.minOrderQty());
        long minPurchaseTotalCents = Math.multiplyExact(moqUnitPriceCents, (long) offer.minOrderQty());
        long lowestUnitPriceCents = offer.tiers().get(offer.tiers().size() - 1).unitPriceCents();
        PackagingRule packaging = offer.packagingRule();
        SamplePolicy sample = offer.samplePolicy();
        return new CatalogItemView.SiblingSkuView(
                offer.id(),
                offer.id(),
                offer.skuCode(),
                offer.title(),
                offer.specs(),
                offer.unit(),
                packaging.baseUnit(),
                packaging.unitsPerPackage(),
                packaging.packagingSpecText(),
                packaging.referenceBaseUnitPriceText(moqUnitPriceCents),
                offer.minOrderQty() == 1,
                sample != null,
                sample == null ? null : sample.sampleUnitPriceCents(),
                sample == null ? null : sample.maxSampleQty(),
                supportsMixedBatch,
                false,
                offer.minOrderQty(),
                offer.purchaseStep(),
                offer.tiers(),
                moqUnitPriceCents,
                moqUnitPriceCents,
                minPurchaseTotalCents,
                lowestUnitPriceCents,
                mixedMoqWaivable,
                offer.mixedGroupId(),
                offer.fulfillmentMode().name(),
                offer.deliveryFeeCents(),
                stock.available(),
                wholesaleAvailabilityState(stock, offer, mixedMoqWaivable));
    }

    private static String resolveClearanceUnit(ClearanceLot lot) {
        if (ClearanceSaleMode.TAKE_ALL.name().equals(lot.saleMode())) {
            return "整批";
        }
        if (lot.assets() == null || lot.assets().isEmpty()) {
            return "件";
        }
        String assetUnit = lot.assets().get(0).unit();
        return assetUnit == null || assetUnit.isBlank() ? "件" : assetUnit;
    }

    static boolean isMixedBatchSupported(WholesaleOffer offer, MixedBatchPolicy policy) {
        return !offer.mixedGroupId().isBlank()
                && policy != null
                && policy.enabled()
                && policy.merchantId().equals(offer.merchantId());
    }

    static boolean isMixedMoqWaivable(WholesaleOffer offer, MixedBatchPolicy policy) {
        return isMixedBatchSupported(offer, policy)
                && policy.waiveSkuMinimum()
                && (!policy.thresholdTypeEnum().isQuantity()
                        || policy.quantityUnit().equals(offer.unit()));
    }

    private static String wholesaleAvailabilityState(
            InventoryItem stock, WholesaleOffer offer, boolean waiveMinimum) {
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
