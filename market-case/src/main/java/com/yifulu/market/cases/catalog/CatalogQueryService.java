package com.yifulu.market.cases.catalog;

import com.yifulu.market.cases.cart.CartViewProjector;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.operations.ReadPage;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandValidation;
import com.yifulu.market.cases.shared.ReadOnlyCaseRuntime;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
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
            String businessHours) {}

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
            List<PickupPointView> pickupPoints) {}

    public sealed interface CartLineView permits PricedCartLineView, UnavailableCartLineView {
        String listingId();

        String merchantId();

        int quantity();

        long seenVersion();

        boolean selected();

        String title();

        boolean purchasable();

        String statusCode();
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
            List<String> deliveryMethods) implements CartLineView {}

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

    public List<Category> categories(String scene) {
        CommandValidation validation = runtime.validation();
        if (scene != null && !scene.isBlank()) {
            validation.requireSceneEnabled(scene);
        }
        return runtime.readOnly(tx -> {
            var categories = new LinkedHashMap<String, Category>();
            var defaults = new ArrayList<>(runtime.settings().categories());
            Collections.sort(defaults);
            for (int index = 0; index < defaults.size(); index++) {
                categories.put(defaults.get(index), Category.builtin(defaults.get(index), index));
            }
            String cursor = null;
            do {
                var page = tx.query(Category.class, new Repository.Query(null, null, null, cursor, CATALOG_PAGE_LIMIT));
                for (var category : page) {
                    categories.put(category.code(), category);
                }
                cursor = page.size() == CATALOG_PAGE_LIMIT ? page.get(page.size() - 1).id() : null;
            } while (cursor != null);
            return categories.values().stream()
                    .filter(category -> scene == null || scene.isBlank()
                            ? (runtime.validation().categoryAllowed(tx, category.code(), null)
                                    && runtime.settings().enabledScenes().stream()
                                            .anyMatch(enabledScene -> category.supportsScene(enabledScene.name())))
                            : runtime.validation().categoryAllowed(tx, category.code(), scene))
                    .sorted(Comparator.comparingInt(Category::sortOrder).thenComparing(Category::code))
                    .toList();
        });
    }

    public ShopView shop(String merchantId) {
        return runtime.readOnly(tx -> {
            Merchant merchant = tx.get(Merchant.class, merchantId);
            require(merchant.stateEnum() == MerchantState.ACTIVE, CommonErrorCode.NOT_FOUND);
            CommandValidation validation = runtime.validation();
            validation.requireSellerTypeAllowed(merchant.sellerType());
            var storefront = tx.find(Storefront.class, merchant.id());
            var pickupPoints = detailHydrator.enabledPickupPoints(tx, merchant.id());
            return new ShopView(
                    merchant.id(),
                    merchant.sellerType().name(),
                    merchant.legalName(),
                    storefront.map(Storefront::shopName).orElse(merchant.legalName()),
                    storefront.map(Storefront::logoRef).orElse(""),
                    storefront.map(Storefront::intro).orElse(""),
                    storefront.map(Storefront::servicePhone).orElse(""),
                    storefront.map(Storefront::pickupAddress).orElse(""),
                    merchant.categories(),
                    pickupPoints);
        });
    }

    public ReadPage catalog(String scene, String search, String merchant, String cursor) {
        return catalog(scene, null, null, null, search, merchant, cursor);
    }

    public ReadPage catalog(
            String scene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String cursor) {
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
                tx, effectiveScene, blank(category), blank(saleMode), blank(spuId), blank(search), blank(merchant),
                blank(cursor)));
    }

    private ReadPage scanCatalogPage(
            CatalogReadRepository tx,
            String effectiveScene,
            String category,
            String saleMode,
            String spuId,
            String search,
            String merchant,
            String initialCursor) {
        var views = new ArrayList<CatalogItemView>(CATALOG_PAGE_LIMIT);
        var pageFacts = detailHydrator.newPageFacts(tx);
        String scanCursor = initialCursor;
        String nextCursor = null;
        while (views.size() < CATALOG_PAGE_LIMIT) {
            var batchIds = tx.searchCatalogIds(new CatalogReadRepository.CatalogQuery(
                    effectiveScene, category, merchant, spuId, saleMode, search, runtime.now(), scanCursor,
                    CATALOG_PAGE_LIMIT));
            if (batchIds.isEmpty()) {
                nextCursor = null;
                break;
            }
            try {
                detailHydrator.prefetchCatalogPage(pageFacts, batchIds);
                for (int index = 0; index < batchIds.size(); index++) {
                    String id = batchIds.get(index);
                    var view = detailHydrator.publicView(pageFacts, id);
                    if (view == null) {
                        continue;
                    }
                    views.add(view);
                    if (views.size() == CATALOG_PAGE_LIMIT) {
                        nextCursor = hasMoreAfter(index, batchIds.size()) ? id : null;
                        break;
                    }
                }
            } finally {
                pageFacts.clearBatchSnapshots();
            }
            if (views.size() == CATALOG_PAGE_LIMIT) {
                break;
            }
            if (batchIds.size() < CATALOG_PAGE_LIMIT) {
                nextCursor = null;
                break;
            }
            scanCursor = batchIds.get(batchIds.size() - 1);
        }
        return new ReadPage(views, nextCursor);
    }

    private static boolean hasMoreAfter(int currentIndex, int batchSize) {
        return (currentIndex + 1) < batchSize || batchSize == CATALOG_PAGE_LIMIT;
    }

    public CatalogItemView detail(String id) {
        return catalogReads.readCatalog(tx -> detailHydrator.hydrateDetail(tx, id));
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
