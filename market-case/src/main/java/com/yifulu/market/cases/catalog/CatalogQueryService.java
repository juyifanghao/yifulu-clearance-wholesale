package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.cart.CartViewProjector;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.merchant.MerchantReadinessEvaluator;
import com.yifulu.market.cases.operations.ReadPage;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.merchant.model.valobj.MerchantTaxPolicy;
import com.yifulu.market.domain.payment.adapter.port.WechatPayPort;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.valobj.CatalogSort;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 公共目录、店铺、商品详情和进货车读模型；详情组装与进货车投影委托给专用协作者。 */
@Service
@Transactional(readOnly = true)
public class CatalogQueryService {
    public record PickupPointView(
            String id,
            String merchantId,
            String name,
            String address,
            String contactPhone,
            String businessHours,
            boolean supportsHeavyClearance) {
        public PickupPointView(
                String id,
                String merchantId,
                String name,
                String address,
                String contactPhone,
                String businessHours) {
            this(id, merchantId, name, address, contactPhone, businessHours, true);
        }
    }

    public record ShopView(
            String merchantId,
            String sellerType,
            String legalName,
            String shopName,
            String logoRef,
            String intro,
            String servicePhone,
            String pickupAddress,
            Set<String> categories,
            List<PickupPointView> pickupPoints,
            MerchantTaxPolicy taxPolicy,
            String readinessState,
            List<String> readinessMissingItems) {}

    public sealed interface CartLineView permits PricedCartLineView, UnavailableCartLineView {
        String listingId();

        String merchantId();

        int quantity();

        long seenVersion();

        boolean selected();

        String title();

        boolean purchasable();

        String statusCode();

        default String firstImage() {
            return "";
        }
    }

    public record UnavailableCartLineView(
            String listingId,
            String merchantId,
            int quantity,
            long seenVersion,
            boolean selected,
            String title,
            boolean purchasable,
            String statusCode) implements CartLineView {}

    public record PricedCartLineView(
            String listingId,
            String merchantId,
            int quantity,
            long seenVersion,
            boolean selected,
            String title,
            String skuCode,
            String spuId,
            Map<String, String> specs,
            String unit,
            int minOrderQty,
            int purchaseStep,
            int matchedTierThreshold,
            long unitPriceCents,
            long lineSubtotalCents,
            int available,
            String mixedGroupId,
            boolean waiveSkuMinimum,
            boolean purchasable,
            boolean versionChanged,
            String statusCode,
            List<String> deliveryMethods,
            String firstImage) implements CartLineView {}

    public record MixedBatchProgressView(
            String mixedGroupId,
            String thresholdType,
            long minimum,
            long current,
            long shortfall,
            boolean satisfied,
            boolean waiveSkuMinimum,
            boolean skuMinimumWaived,
            String quantityUnit,
            boolean unitConflict) {}

    public record CartMerchantGroupView(
            String merchantId,
            String merchantName,
            String sellerType,
            boolean merchantActive,
            List<CartLineView> lines,
            List<MixedBatchProgressView> mixedProgress,
            int selectedCount,
            long selectedGoodsCents,
            boolean canCheckout) {}

    public record CartView(
            String id,
            long version,
            String ownerId,
            List<Cart.Item> items,
            List<CartMerchantGroupView> merchantGroups) {}

    private static final int CATALOG_PAGE_LIMIT = 100;

    private final ActorAuthorization authorization;
    private final ReadOnlyCaseRuntime runtime;
    private final CatalogUnitOfWork catalogReads;
    private final CatalogDetailHydrator detailHydrator;
    private final CartViewProjector cartViewProjector;
    private WechatPayPort wechatPayPort;

    public CatalogQueryService(CaseSupport support, CatalogUnitOfWork catalogReads) {
        this(support, support, catalogReads);
    }

    @Autowired
    public CatalogQueryService(
            ActorAuthorization authorization, ReadOnlyCaseRuntime runtime, CatalogUnitOfWork catalogReads) {
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.catalogReads = Objects.requireNonNull(catalogReads, "catalogReads");
        this.detailHydrator = new CatalogDetailHydrator(this.runtime);
        this.cartViewProjector = new CartViewProjector(this.runtime);
    }

    @Autowired(required = false)
    public void setWechatPayPort(WechatPayPort wechatPayPort) {
        this.wechatPayPort = wechatPayPort;
    }

    public MerchantReadinessEvaluator.Result evaluateReadiness(Merchant merchant) {
        return MerchantReadinessEvaluator.evaluate(merchant, runtime.settings(), wechatPayPort);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @Cacheable(cacheNames = MarketCacheNames.CATEGORIES, key = "T(com.yifulu.market.cases.catalog.MarketCacheNames).categoriesKey(#scene)")
    public List<Category> categories(String scene) {
        CommandValidation validation = runtime.validation();
        String normalizedScene = blank(scene);
        if (normalizedScene != null) {
            validation.requireSceneEnabled(normalizedScene);
        }
        return runtime.readOnly(tx -> activePublicCategories(tx, normalizedScene));
    }

    private List<Category> activePublicCategories(ReadRepository tx, String normalizedScene) {
        var categories = new LinkedHashMap<String, Category>();
        var defaults = new ArrayList<>(runtime.settings().categories());
        Collections.sort(defaults);
        for (int index = 0; index < defaults.size(); index++) {
            categories.put(defaults.get(index), Category.builtin(defaults.get(index), index));
        }
        var persistedByCode = new HashMap<String, Category>();
        String cursor = null;
        do {
            var page = tx.query(Category.class, new Repository.Query(null, null, null, cursor, CATALOG_PAGE_LIMIT));
            for (var category : page) {
                categories.put(category.code(), category);
                persistedByCode.put(category.code(), category);
            }
            cursor = page.size() == CATALOG_PAGE_LIMIT ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        ReadRepository cachedTx = new ReadRepository() {
            @Override
            public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
                return type == Category.class
                        ? Optional.ofNullable(type.cast(persistedByCode.get(id)))
                        : tx.find(type, id);
            }

            @Override
            public <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query) {
                return tx.query(type, query);
            }
        };
        return categories.values().stream()
                .filter(category -> normalizedScene == null
                        ? (runtime.validation().categoryAllowed(cachedTx, category.code(), null)
                                && runtime.settings().enabledScenes().stream()
                                        .anyMatch(enabledScene -> category.supportsScene(enabledScene.name())))
                        : runtime.validation().categoryAllowed(cachedTx, category.code(), normalizedScene))
                .sorted(Comparator.comparingInt(Category::sortOrder).thenComparing(Category::code))
                .toList();
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @Cacheable(cacheNames = MarketCacheNames.SHOP, key = "#merchantId.strip()", condition = "#merchantId != null && !#merchantId.isBlank()", sync = true)
    public ShopView shop(String merchantId) {
        String normalizedMerchantId = merchantId == null ? null : merchantId.strip();
        return runtime.readOnly(tx -> {
            Merchant merchant = tx.get(Merchant.class, normalizedMerchantId);
            require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
            CommandValidation validation = runtime.validation();
            validation.requireSellerTypeAllowed(merchant.sellerType());
            var storefront = tx.find(Storefront.class, merchant.id());
            var pickupPoints = detailHydrator.enabledPickupPoints(tx, merchant.id());
            var readiness = evaluateReadiness(merchant);
            Set<String> merchantCategories = merchant.categories();
            var visibleCategories = new LinkedHashSet<String>();
            if (!merchantCategories.isEmpty()) {
                for (var category : activePublicCategories(tx, null)) {
                    if (merchantCategories.contains(category.code())) {
                        visibleCategories.add(category.code());
                    }
                }
            }
            return new ShopView(
                    merchant.id(),
                    merchant.sellerType().name(),
                    merchant.legalName(),
                    storefront.map(Storefront::shopName).orElse(merchant.legalName()),
                    storefront.map(Storefront::logoRef).orElse(""),
                    storefront.map(Storefront::intro).orElse(""),
                    storefront.map(Storefront::servicePhone).orElse(""),
                    storefront.map(Storefront::pickupAddress).orElse(""),
                    Collections.unmodifiableSet(visibleCategories),
                    pickupPoints,
                    merchant.taxPolicy(),
                    readiness.state().name(),
                    readiness.missingItems());
        });
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @Cacheable(cacheNames = MarketCacheNames.CATALOG_LIST, condition = "(#search == null || #search.isBlank()) && (#cursor == null || #cursor.isBlank())", unless = "#result == null || #result.items().isEmpty()", key = "T(com.yifulu.market.cases.catalog.MarketCacheNames).catalogListKey("
            + "#scene, null, null, null, #merchant, null, null, null, null, null, null, null)")
    public ReadPage catalog(String scene, String search, String merchant, String cursor) {
        return catalog(scene, null, null, null, search, merchant, cursor, null, null);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @Cacheable(cacheNames = MarketCacheNames.CATALOG_LIST, condition = "(#search == null || #search.isBlank()) && (#cursor == null || #cursor.isBlank())", unless = "#result == null || #result.items().isEmpty()", key = "T(com.yifulu.market.cases.catalog.MarketCacheNames).catalogListKey("
            + "#scene, #category, #saleMode, #spuId, #merchant, null, null, null, null, null, null, null)")
    public ReadPage catalog(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String cursor) {
        return catalog(scene, category, saleMode, spuId, search, merchant, cursor, null, null);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @Cacheable(cacheNames = MarketCacheNames.CATALOG_LIST, condition = "(#search == null || #search.isBlank()) && (#cursor == null || #cursor.isBlank())", unless = "#result == null || #result.items().isEmpty()", key = "T(com.yifulu.market.cases.catalog.MarketCacheNames).catalogListKey("
            + "#scene, #category, #saleMode, #spuId, #merchant, null, #sortBy, #inStockOnly, "
            + "null, null, null, null)")
    public ReadPage catalog(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String cursor,
            String sortBy,
            Boolean inStockOnly) {
        return catalog(
                scene, category, saleMode, spuId, search, merchant, cursor, sortBy, inStockOnly, null, null, null,
                null);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @Cacheable(cacheNames = MarketCacheNames.CATALOG_LIST, condition = "(#search == null || #search.isBlank()) && (#cursor == null || #cursor.isBlank())", unless = "#result == null || #result.items().isEmpty()", key = "T(com.yifulu.market.cases.catalog.MarketCacheNames).catalogListKey("
            + "#scene, #category, #saleMode, #spuId, #merchant, null, #sortBy, #inStockOnly, "
            + "#singleUnitOnly, #sampleOnly, #mixedBatchOnly, #inspectionOnly)")
    public ReadPage catalog(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String cursor,
            String sortBy,
            Boolean inStockOnly,
            Boolean singleUnitOnly,
            Boolean sampleOnly,
            Boolean mixedBatchOnly,
            Boolean inspectionOnly) {
        CatalogSort parsedSort = CatalogSort.parseOrDefault(sortBy);
        boolean effectiveInStockOnly = Boolean.TRUE.equals(inStockOnly);
        boolean effectiveSingleUnitOnly = Boolean.TRUE.equals(singleUnitOnly);
        boolean effectiveSampleOnly = Boolean.TRUE.equals(sampleOnly);
        boolean effectiveMixedBatchOnly = Boolean.TRUE.equals(mixedBatchOnly);
        boolean effectiveInspectionOnly = Boolean.TRUE.equals(inspectionOnly);
        String normalizedCursor = blank(cursor);
        CatalogReadRepository.PriceCursor initialPriceCursor = parsedSort.isPriceSorted() && normalizedCursor != null
                ? CatalogReadRepository.PriceCursor.parse(normalizedCursor)
                : null;
        String normalizedScene = blank(scene);
        if (normalizedScene != null) {
            runtime.validation().requireSceneEnabled(normalizedScene);
        }
        String effectiveScene = normalizedScene != null
                ? normalizedScene
                : (runtime.settings().enabledScenes().size() == 1
                        ? runtime.settings().enabledScenes().iterator().next().name()
                        : null);
        return catalogReads.readCatalog(tx -> scanCatalogPage(
                tx,
                effectiveScene,
                blank(category),
                blank(saleMode),
                blank(spuId),
                blank(search),
                blank(merchant),
                normalizedCursor,
                initialPriceCursor,
                parsedSort,
                effectiveInStockOnly,
                effectiveSingleUnitOnly,
                effectiveSampleOnly,
                effectiveMixedBatchOnly,
                effectiveInspectionOnly));
    }

    private ReadPage scanCatalogPage(
            CatalogReadRepository tx,
            String effectiveScene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String initialIdCursor,
            CatalogReadRepository.PriceCursor initialPriceCursor,
            CatalogSort sortBy,
            boolean inStockOnly,
            boolean singleUnitOnly,
            boolean sampleOnly,
            boolean mixedBatchOnly,
            boolean inspectionOnly) {
        var views = new ArrayList<CatalogItemView>(CATALOG_PAGE_LIMIT);
        var pageFacts = detailHydrator.newPageFacts(tx);
        String scanIdCursor = sortBy.isPriceSorted() ? null : initialIdCursor;
        CatalogReadRepository.PriceCursor scanPriceCursor = initialPriceCursor;
        String nextCursor = null;
        boolean hasCapabilityFilter = singleUnitOnly || sampleOnly || mixedBatchOnly || inspectionOnly;
        while (views.size() < CATALOG_PAGE_LIMIT) {
            List<CatalogReadRepository.CatalogCandidate> batchCandidates;
            if (!sortBy.isPriceSorted() && !inStockOnly && !hasCapabilityFilter) {
                var batchIds = tx.searchCatalogIds(new CatalogReadRepository.CatalogQuery(
                        effectiveScene, category, merchant, spuId, saleMode, search, runtime.now(), scanIdCursor,
                        CATALOG_PAGE_LIMIT));
                batchCandidates = batchIds.stream()
                        .map(id -> new CatalogReadRepository.CatalogCandidate(id, 0L))
                        .toList();
            } else {
                batchCandidates = tx.searchCatalogCandidates(new CatalogReadRepository.CatalogQuery(
                        effectiveScene,
                        category,
                        merchant,
                        spuId,
                        saleMode,
                        search,
                        runtime.now(),
                        scanIdCursor,
                        scanPriceCursor,
                        sortBy,
                        inStockOnly,
                        singleUnitOnly,
                        sampleOnly,
                        mixedBatchOnly,
                        inspectionOnly,
                        CATALOG_PAGE_LIMIT));
            }
            if (batchCandidates.isEmpty()) {
                nextCursor = null;
                break;
            }
            List<String> batchIds = batchCandidates.stream()
                    .map(CatalogReadRepository.CatalogCandidate::id)
                    .toList();
            try {
                detailHydrator.prefetchCatalogPage(pageFacts, batchIds);
                for (int index = 0; index < batchCandidates.size(); index++) {
                    var candidate = batchCandidates.get(index);
                    var view = detailHydrator.publicView(pageFacts, candidate.id());
                    if (view == null) {
                        continue;
                    }
                    if (inStockOnly && !isPurchasableInStock(view)) {
                        continue;
                    }
                    if (singleUnitOnly && !view.supportsSingleUnit()) {
                        continue;
                    }
                    if (sampleOnly && !view.supportsSampleBuy()) {
                        continue;
                    }
                    if (mixedBatchOnly && !view.supportsMixedBatch()) {
                        continue;
                    }
                    if (inspectionOnly && !view.supportsInspection()) {
                        continue;
                    }
                    views.add(view);
                    if (views.size() == CATALOG_PAGE_LIMIT) {
                        nextCursor = hasMoreAfter(index, batchCandidates.size())
                                ? candidate.cursorFor(sortBy)
                                : null;
                        break;
                    }
                }
            } finally {
                pageFacts.clearBatchSnapshots();
            }
            if (views.size() == CATALOG_PAGE_LIMIT) {
                break;
            }
            if (batchCandidates.size() < CATALOG_PAGE_LIMIT) {
                nextCursor = null;
                break;
            }
            var lastCandidate = batchCandidates.get(batchCandidates.size() - 1);
            if (sortBy.isPriceSorted()) {
                scanPriceCursor = new CatalogReadRepository.PriceCursor(
                        lastCandidate.sortPriceCents(), lastCandidate.id());
            } else {
                scanIdCursor = lastCandidate.id();
            }
        }
        return new ReadPage(views, nextCursor);
    }

    private static boolean isPurchasableInStock(CatalogItemView view) {
        return "AVAILABLE".equals(view.availability()) && view.available() > 0;
    }

    private static boolean hasMoreAfter(int currentIndex, int batchSize) {
        return (currentIndex + 1) < batchSize || batchSize == CATALOG_PAGE_LIMIT;
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @Cacheable(cacheNames = MarketCacheNames.CATALOG_DETAIL, key = "#id.strip()", condition = "#id != null && !#id.isBlank()", sync = true)
    public CatalogItemView detail(String id) {
        String normalizedId = id == null ? null : id.strip();
        return catalogReads.readCatalog(tx -> detailHydrator.hydrateDetail(tx, normalizedId));
    }

    public Cart cart(Actor actor) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            return tx.find(Cart.class, actor.userId())
                    .orElse(new Cart(actor.userId(), -1, actor.userId(), List.of()));
        });
    }

    public CartView cartView(Actor actor) {
        return runtime.readOnly(tx -> {
            authorization.user(tx, actor);
            var cart = tx.find(Cart.class, actor.userId())
                    .orElse(new Cart(actor.userId(), -1, actor.userId(), List.of()));
            return cartViewProjector.project(tx, cart);
        });
    }

    private static String blank(String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
