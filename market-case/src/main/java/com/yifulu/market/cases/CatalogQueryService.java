package com.yifulu.market.cases;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogUnitOfWork;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 公共目录、店铺、商品详情和进货车读模型。 */
public final class CatalogQueryService {
    private final CaseSupport caseSupport;
    private final CatalogUnitOfWork catalogReads;

    public CatalogQueryService(CaseSupport support, CatalogUnitOfWork catalogReads) {
        this.caseSupport = support;
        this.catalogReads = Objects.requireNonNull(catalogReads);
    }

    public List<Category> categories(String scene) {
        if (scene != null && !scene.isBlank()) {
            caseSupport.requireSceneEnabled(scene);
        }
        return caseSupport.uow.readOnly(tx -> {
            var categories = new LinkedHashMap<String, Category>();
            var defaults = new ArrayList<>(caseSupport.settings.categories());
            Collections.sort(defaults);
            for (int i = 0; i < defaults.size(); i++) {
                categories.put(defaults.get(i), Category.builtin(defaults.get(i), i));
            }
            String cursor = null;
            do {
                var page = tx.query(Category.class, new Repository.Query(null, null, null, cursor, 100));
                for (var category : page) {
                    categories.put(category.code(), category);
                }
                cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
            } while (cursor != null);
            return categories.values().stream()
                    .filter(category -> scene == null || scene.isBlank()
                            ? (caseSupport.categoryAllowed(tx, category.code(), null)
                                    && caseSupport.settings.enabledScenes().stream()
                                            .anyMatch(sc -> category.supportsScene(sc.name())))
                            : caseSupport.categoryAllowed(tx, category.code(), scene))
                    .sorted(Comparator.comparingInt(Category::sortOrder).thenComparing(Category::code))
                    .toList();
        });
    }

    public Map<String, Object> shop(String merchantId) {
        return caseSupport.uow.readOnly(tx -> {
            var merchant = tx.get(Merchant.class, merchantId);
            require(merchant.state().equals("ACTIVE"), "NOT_FOUND");
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            var storefront = tx.find(Storefront.class, merchant.id());
            var result = new LinkedHashMap<String, Object>();
            result.put("merchantId", merchant.id());
            result.put("sellerType", merchant.sellerType().name());
            result.put("legalName", merchant.legalName());
            result.put("shopName", storefront.map(Storefront::shopName).orElse(merchant.legalName()));
            result.put("logoRef", storefront.map(Storefront::logoRef).orElse(""));
            result.put("intro", storefront.map(Storefront::intro).orElse(""));
            result.put("servicePhone", storefront.map(Storefront::servicePhone).orElse(""));
            result.put("pickupAddress", storefront.map(Storefront::pickupAddress).orElse(""));
            result.put("categories", merchant.categories());
            result.put("pickupPoints", enabledPickupPoints(tx, merchant.id()));
            return result;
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
            caseSupport.requireSceneEnabled(normalizedScene);
        }
        String effectiveScene = normalizedScene != null
                ? normalizedScene
                : (caseSupport.settings.enabledScenes().size() == 1
                        ? caseSupport.settings.enabledScenes().iterator().next().name()
                        : null);
        return catalogReads.readCatalog(tx -> {
            var rows = new ArrayList<Object>(100);
            var legacyAvailability = new ArrayList<LegacyAvailability>();
            String scanCursor = blank(cursor);
            String nextCursor = null;
            while (rows.size() < 100) {
                var batchIds = tx.searchCatalogIds(new CatalogReadRepository.CatalogQuery(
                        effectiveScene,
                        blank(category),
                        blank(merchant),
                        blank(spuId),
                        blank(saleMode),
                        blank(search),
                        caseSupport.now(),
                        scanCursor,
                        100));
                if (batchIds.isEmpty()) {
                    nextCursor = null;
                    break;
                }
                var pageFacts = new PageFacts(tx);
                for (int i = 0; i < batchIds.size(); i++) {
                    String id = batchIds.get(i);
                    var view = publicView(pageFacts, tx.get(Listing.class, id), legacyAvailability);
                    if (view != null) {
                        rows.add(view);
                        if (rows.size() == 100) {
                            boolean moreInBatch = (i + 1) < batchIds.size();
                            boolean possiblyMoreInDb = batchIds.size() == 100;
                            nextCursor = (moreInBatch || possiblyMoreInDb) ? id : null;
                            break;
                        }
                    }
                }
                if (rows.size() == 100)
                    break;
                if (batchIds.size() < 100) {
                    nextCursor = null;
                    break;
                }
                scanCursor = batchIds.get(batchIds.size() - 1);
            }
            applyLegacyAvailability(tx, legacyAvailability);
            return new ReadPage(rows, nextCursor);
        });
    }

    public Map<String, Object> detail(String id) {
        return catalogReads.readCatalog(tx -> {
            var listing = tx.get(Listing.class, id);
            caseSupport.requireSceneEnabled(listing.scene());
            listing.purchasable();
            var merchant = tx.get(Merchant.class, listing.merchantId());
            require(merchant.state().equals("ACTIVE"), "NOT_FOUND");
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            var legacyAvailability = new ArrayList<LegacyAvailability>(1);
            var result = publicView(tx, listing, legacyAvailability);
            require(result != null, "NOT_FOUND");
            applyLegacyAvailability(tx, legacyAvailability);
            result.put("pickupPoints", enabledPickupPoints(tx, listing.merchantId()));
            if (listing.scene().equals("WHOLESALE")) {
                String spuId = (String) result.get("spuId");
                var siblingIds = new ArrayList<String>();
                String sibCursor = null;
                while (siblingIds.size() < 500) {
                    int batchLimit = Math.min(100, 500 - siblingIds.size());
                    var pageIds = tx.searchCatalogIds(new CatalogReadRepository.CatalogQuery(
                            "WHOLESALE",
                            null,
                            listing.merchantId(),
                            spuId,
                            null,
                            null,
                            caseSupport.now(),
                            sibCursor,
                            batchLimit));
                    siblingIds.addAll(pageIds);
                    if (pageIds.size() < batchLimit)
                        break;
                    sibCursor = pageIds.get(pageIds.size() - 1);
                }
                var siblingListings = tx.findAll(Listing.class, siblingIds);
                var targetIds = siblingListings.values().stream().map(Listing::targetId).toList();
                var stockIds = siblingListings.values().stream().map(Listing::stockId).toList();
                var offers = tx.findAll(WholesaleOffer.class, targetIds);
                var stocks = tx.findAll(InventoryItem.class, stockIds);
                var siblings = new ArrayList<Map<String, Object>>();
                for (String siblingId : siblingIds) {
                    var siblingListing = siblingListings.get(siblingId);
                    if (siblingListing == null)
                        continue;
                    var offer = offers.get(siblingListing.targetId());
                    var stock = stocks.get(siblingListing.stockId());
                    if (offer == null || stock == null || !"PUBLISHED".equals(siblingListing.state())
                            || siblingListing.contentVersion() != offer.version())
                        continue;
                    if (!merchant.categories().contains(offer.category())
                            || !caseSupport.categoryAllowed(tx, offer.category(), "WHOLESALE")
                            || !dropshipSupplierActive(tx, listing.merchantId(), offer.fulfillmentMode(),
                                    offer.supplierId())) {
                        continue;
                    }
                    var row = new LinkedHashMap<String, Object>();
                    row.put("listingId", siblingListing.id());
                    row.put("offerId", offer.id());
                    row.put("skuCode", offer.skuCode());
                    row.put("title", offer.title());
                    row.put("specs", offer.specs());
                    row.put("unit", offer.unit());
                    row.put("minOrderQty", offer.minOrderQty());
                    row.put("purchaseStep", offer.purchaseStep());
                    row.put("tiers", offer.tiers());
                    row.put("priceCents", offer.tiers().get(0).unitPriceCents());
                    row.put("mixedGroupId", offer.mixedGroupId());
                    row.put("fulfillmentMode", offer.fulfillmentMode().name());
                    row.put("deliveryFeeCents", offer.deliveryFeeCents());
                    row.put("available", stock.available());
                    row.put(
                            "availability",
                            stock.available() > 0 ? "AVAILABLE" : stock.reserved() > 0 ? "RESERVED" : "SOLD_OUT");
                    siblings.add(row);
                }
                siblings.sort(
                        Comparator.comparing((Map<String, Object> row) -> (String) row.get("skuCode"))
                                .thenComparing(row -> (String) row.get("listingId")));
                result.put("siblingSkus", siblings);
            }
            return result;
        });
    }

    private record LegacyAvailability(InventoryItem stock, Map<String, Object> row) {}

    /** Reuse shared lookup results only inside this batch and its existing read snapshot. */
    private static final class PageFacts implements ReadRepository {
        private final ReadRepository source;
        private final Map<Class<?>, Map<String, Optional<? extends Aggregate>>> byType = new HashMap<>();

        PageFacts(ReadRepository source) {
            this.source = source;
        }

        @Override
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            if (type != Merchant.class && type != Storefront.class && type != Category.class
                    && type != MixedBatchPolicy.class && type != Supplier.class)
                return source.find(type, id);
            return byType.computeIfAbsent(type, ignored -> new HashMap<>())
                    .computeIfAbsent(id, key -> source.find(type, key)).map(type::cast);
        }

        @Override
        public <T extends Aggregate> List<T> query(Class<T> type, Repository.Query query) {
            return source.query(type, query);
        }
    }

    private static void applyLegacyAvailability(ReadRepository tx, List<LegacyAvailability> candidates) {
        if (candidates.isEmpty())
            return;
        var paused = LegacyStockReview.pausedStockIds(tx, candidates.stream().map(LegacyAvailability::stock).toList());
        for (var candidate : candidates) {
            if (paused.contains(candidate.stock().id())) {
                candidate.row().put("available", 0);
                candidate.row().put("availability", "PAUSED");
            }
        }
    }

    private Map<String, Object> publicView(ReadRepository tx, Listing listing,
            List<LegacyAvailability> legacyAvailability) {
        if (!"PUBLISHED".equals(listing.state()) || !caseSupport.settings.isSceneEnabled(listing.scene())) {
            return null;
        }
        var stock = tx.get(InventoryItem.class, listing.stockId());
        var merchant = tx.get(Merchant.class, listing.merchantId());
        if (!"ACTIVE".equals(merchant.state()) || !caseSupport.settings.isSellerTypeAllowed(merchant.sellerType())) {
            return null;
        }
        var result = new LinkedHashMap<String, Object>();
        result.put("id", listing.id());
        result.put("scene", listing.scene());
        result.put("merchantId", listing.merchantId());
        String displayName = tx.find(Storefront.class, listing.merchantId())
                .map(Storefront::shopName)
                .orElse(merchant.legalName());
        result.put("merchantName", displayName);
        result.put("sellerType", merchant.sellerType().name());
        result.put("listingVersion", listing.version());
        result.put("available", stock.available());
        result.put(
                "availability",
                stock.available() > 0 ? "AVAILABLE" : stock.reserved() > 0 ? "RESERVED" : "SOLD_OUT");
        if (listing.scene().equals("CLEARANCE")) {
            var lot = tx.get(ClearanceLot.class, listing.targetId());
            if (listing.contentVersion() != lot.version() || !caseSupport.now().isBefore(lot.expiresAt())
                    || !merchant.categories().contains(lot.category())
                    || !caseSupport.categoryAllowed(tx, lot.category(), "CLEARANCE")
                    || !dropshipSupplierActive(tx, listing.merchantId(), lot.fulfillmentMode(), lot.supplierId())) {
                return null;
            }
            if (stock.legacySnapshot() && !stock.replenishable())
                legacyAvailability.add(new LegacyAvailability(stock, result));
            result.put("title", lot.title());
            result.put("category", lot.category());
            result.put("saleMode", lot.saleMode());
            result.put("priceCents", lot.unitOrLotPriceCents());
            result.put("negotiable", lot.negotiable());
            result.put("disclosure", lot.disclosure());
            result.put(
                    "assets",
                    lot.assets().stream()
                            .map(asset -> Map.of(
                                    "name", asset.name(),
                                    "quantity", asset.quantity(),
                                    "unit", asset.unit()))
                            .toList());
            result.put("deliveryMethods", lot.deliveryMethods().stream().map(Enum::name).sorted().toList());
            result.put("deliveryFeeCents", lot.deliveryFeeCents());
            result.put("fulfillmentMode", lot.fulfillmentMode().name());
            result.put("contentVersion", lot.version());
            result.put("expiresAt", lot.expiresAt());
        } else {
            var offer = tx.get(WholesaleOffer.class, listing.targetId());
            if (listing.contentVersion() != offer.version() || !merchant.categories().contains(offer.category())
                    || !caseSupport.categoryAllowed(tx, offer.category(), "WHOLESALE")
                    || !dropshipSupplierActive(tx, listing.merchantId(), offer.fulfillmentMode(), offer.supplierId())) {
                return null;
            }
            result.put("title", offer.title());
            result.put("category", offer.category());
            result.put("spuId", offer.spuId());
            result.put("skuCode", offer.skuCode());
            result.put("specs", offer.specs());
            result.put("unit", offer.unit());
            result.put("minOrderQty", offer.minOrderQty());
            result.put("purchaseStep", offer.purchaseStep());
            result.put("tiers", offer.tiers());
            result.put("priceCents", offer.tiers().get(0).unitPriceCents());
            result.put("mixedGroupId", offer.mixedGroupId());
            if (!offer.mixedGroupId().isBlank()) {
                result.put(
                        "mixedPolicy",
                        tx.get(MixedBatchPolicy.class, offer.mixedGroupId()));
            }
            result.put("description", offer.description());
            result.put("images", offer.images());
            result.put("deliveryMethods", offer.deliveryMethods().stream().map(Enum::name).sorted().toList());
            result.put("deliveryFeeCents", offer.deliveryFeeCents());
            result.put("fulfillmentMode", offer.fulfillmentMode().name());
            result.put("contentVersion", offer.version());
        }
        return result;
    }

    public Cart cart(Actor actor) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, actor);
            return tx.find(Cart.class, actor.userId())
                    .orElse(new Cart(actor.userId(), -1, actor.userId(), List.of()));
        });
    }

    public Map<String, Object> cartView(Actor actor) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, actor);
            var cart = tx.find(Cart.class, actor.userId())
                    .orElse(new Cart(actor.userId(), -1, actor.userId(), List.of()));
            var byMerchant = new LinkedHashMap<String, List<Cart.Item>>();
            for (var item : cart.items()) {
                byMerchant.computeIfAbsent(item.merchantId(), ignored -> new ArrayList<>()).add(item);
            }
            var groups = new ArrayList<Map<String, Object>>();
            for (var entry : byMerchant.entrySet()) {
                String merchantId = entry.getKey();
                var merchant = tx.find(Merchant.class, merchantId);
                boolean merchantActive = merchant.isPresent() && merchant.get().state().equals("ACTIVE");
                String merchantName = tx.find(Storefront.class, merchantId)
                        .map(Storefront::shopName)
                        .orElseGet(() -> merchant.map(Merchant::legalName).orElse(merchantId));
                var selectedGroupOffers = new LinkedHashMap<String, List<WholesaleOffer>>();
                var selectedQuantity = new HashMap<String, Integer>();
                for (var item : entry.getValue()) {
                    if (!Boolean.TRUE.equals(item.selected())) {
                        continue;
                    }
                    var listing = tx.find(Listing.class, item.listingId());
                    var offer = listing
                            .filter(lst -> lst.scene().equals("WHOLESALE"))
                            .flatMap(lst -> tx.find(WholesaleOffer.class, lst.targetId()));
                    if (merchantActive
                            && offer.isPresent()
                            && listing.isPresent()
                            && listing.get().state().equals("PUBLISHED")
                            && merchant.get().categories().contains(offer.get().category())
                            && caseSupport.categoryAllowed(tx, offer.get().category(), "WHOLESALE")
                            && dropshipSupplierActive(tx, merchantId, offer.get().fulfillmentMode(),
                                    offer.get().supplierId())) {
                        selectedQuantity.put(offer.get().id(), item.quantity());
                        if (!offer.get().mixedGroupId().isBlank()) {
                            selectedGroupOffers
                                    .computeIfAbsent(offer.get().mixedGroupId(), ignored -> new ArrayList<>())
                                    .add(offer.get());
                        }
                    }
                }
                var mixedProgress = new ArrayList<Map<String, Object>>();
                var satisfiedPolicies = new HashMap<String, MixedBatchPolicy>();
                for (var group : selectedGroupOffers.entrySet()) {
                    var policyOptional = tx.find(MixedBatchPolicy.class, group.getKey());
                    if (policyOptional.isEmpty() || !policyOptional.get().enabled()) {
                        continue;
                    }
                    var policy = policyOptional.get();
                    long current = 0;
                    boolean unitConflict = false;
                    for (var offer : group.getValue()) {
                        int quantity = selectedQuantity.getOrDefault(offer.id(), 0);
                        if (policy.thresholdType().equals("QUANTITY")) {
                            if (!policy.quantityUnit().equals(offer.unit())) {
                                unitConflict = true;
                            } else {
                                current = Checks.addAmount(current, quantity);
                            }
                        } else {
                            current = Checks.addAmount(
                                    current,
                                    Checks.multiplyAmount(offer.tierPrice(quantity), quantity));
                        }
                    }
                    boolean satisfied = !unitConflict && current >= policy.minimum();
                    boolean skuMinimumWaived = satisfied && policy.waivesSkuMinimumFor(group.getValue().size());
                    if (satisfied) {
                        satisfiedPolicies.put(policy.id(), policy);
                    }
                    var progress = new LinkedHashMap<String, Object>();
                    progress.put("mixedGroupId", policy.id());
                    progress.put("thresholdType", policy.thresholdType());
                    progress.put("minimum", policy.minimum());
                    progress.put("current", current);
                    progress.put("shortfall", satisfied ? 0L : Math.max(0L, policy.minimum() - current));
                    progress.put("satisfied", satisfied);
                    progress.put("waiveSkuMinimum", policy.waiveSkuMinimum());
                    progress.put("skuMinimumWaived", skuMinimumWaived);
                    progress.put("quantityUnit", policy.quantityUnit());
                    progress.put("unitConflict", unitConflict);
                    mixedProgress.add(progress);
                }
                var lines = new ArrayList<Map<String, Object>>();
                int selectedCount = 0;
                long selectedGoodsCents = 0;
                boolean allSelectedValid = true;
                for (var item : entry.getValue()) {
                    var listingOptional = tx.find(Listing.class, item.listingId());
                    var offerOptional = listingOptional
                            .filter(lst -> lst.scene().equals("WHOLESALE"))
                            .flatMap(lst -> tx.find(WholesaleOffer.class, lst.targetId()));
                    var stockOptional = listingOptional.flatMap(
                            listing -> tx.find(InventoryItem.class, listing.stockId()));
                    var row = new LinkedHashMap<String, Object>();
                    row.put("listingId", item.listingId());
                    row.put("merchantId", merchantId);
                    row.put("quantity", item.quantity());
                    row.put("seenVersion", item.seenVersion());
                    row.put("selected", item.selected());
                    if (offerOptional.isEmpty() || listingOptional.isEmpty() || stockOptional.isEmpty()) {
                        row.put("title", "已失效商品");
                        row.put("purchasable", false);
                        row.put("statusCode", "UNPUBLISHED");
                        if (Boolean.TRUE.equals(item.selected())) {
                            allSelectedValid = false;
                        }
                        lines.add(row);
                        continue;
                    }
                    var offer = offerOptional.get();
                    var listing = listingOptional.get();
                    var stock = stockOptional.get();
                    boolean published = merchantActive && listing.state().equals("PUBLISHED");
                    boolean categoryAllowed = merchant.isPresent()
                            && merchant.get().categories().contains(offer.category())
                            && caseSupport.categoryAllowed(tx, offer.category(), "WHOLESALE");
                    boolean supplierActive = dropshipSupplierActive(
                            tx, merchantId, offer.fulfillmentMode(), offer.supplierId());
                    long unitCents = offer.tierPrice(item.quantity());
                    long subtotal = Checks.multiplyAmount(unitCents, item.quantity());
                    boolean waive = !offer.mixedGroupId().isBlank()
                            && Boolean.TRUE.equals(item.selected())
                            && satisfiedPolicies.containsKey(offer.mixedGroupId())
                            && satisfiedPolicies.get(offer.mixedGroupId()).waivesSkuMinimumFor(
                                    selectedGroupOffers.getOrDefault(offer.mixedGroupId(), List.of()).size());
                    boolean sceneEnabled = caseSupport.settings.isSceneEnabled("WHOLESALE");
                    boolean sellerTypeAllowed = merchant.isPresent()
                            && caseSupport.settings.isSellerTypeAllowed(merchant.get().sellerType());
                    String status = "OK";
                    if (!sceneEnabled) {
                        status = "SCENE_NOT_ENABLED";
                    } else if (!merchantActive) {
                        status = "MERCHANT_INACTIVE";
                    } else if (!sellerTypeAllowed) {
                        status = "SELLER_TYPE_NOT_ENABLED";
                    } else if (!published) {
                        status = "UNPUBLISHED";
                    } else if (!categoryAllowed) {
                        status = "CATEGORY_NOT_ALLOWED";
                    } else if (!supplierActive) {
                        status = "SUPPLIER_DISABLED";
                    } else if (stock.available() < item.quantity()) {
                        status = "OUT_OF_STOCK";
                    } else if (!offer.mixedGroupId().isBlank()
                            && Boolean.TRUE.equals(item.selected())
                            && !satisfiedPolicies.containsKey(offer.mixedGroupId())) {
                        status = "MIXED_THRESHOLD_NOT_MET";
                    } else if (!waive && item.quantity() < offer.minOrderQty()) {
                        status = "BELOW_MINIMUM";
                    } else if ((waive
                            ? item.quantity() % offer.purchaseStep()
                            : (item.quantity() - offer.minOrderQty()) % offer.purchaseStep()) != 0) {
                        status = "INVALID_PURCHASE_STEP";
                    }
                    row.put("title", offer.title());
                    row.put("skuCode", offer.skuCode());
                    row.put("spuId", offer.spuId());
                    row.put("specs", offer.specs());
                    row.put("unit", offer.unit());
                    row.put("minOrderQty", offer.minOrderQty());
                    row.put("purchaseStep", offer.purchaseStep());
                    row.put("matchedTierThreshold", offer.matchedTier(item.quantity()).threshold());
                    row.put("unitPriceCents", unitCents);
                    row.put("lineSubtotalCents", subtotal);
                    row.put("available", stock.available());
                    row.put("mixedGroupId", offer.mixedGroupId());
                    row.put("purchasable",
                            published && categoryAllowed && supplierActive && sceneEnabled && sellerTypeAllowed
                                    && stock.available() >= item.quantity());
                    row.put("versionChanged", offer.version() != item.seenVersion());
                    row.put("statusCode", status);
                    if (Boolean.TRUE.equals(item.selected())) {
                        selectedCount++;
                        selectedGoodsCents = Checks.addAmount(selectedGoodsCents, subtotal);
                        if (!status.equals("OK")) {
                            allSelectedValid = false;
                        }
                    }
                    lines.add(row);
                }
                var group = new LinkedHashMap<String, Object>();
                group.put("merchantId", merchantId);
                group.put("merchantName", merchantName);
                group.put("sellerType", merchant.map(groupMerchant -> groupMerchant.sellerType().name())
                        .orElse(SellerType.MERCHANT.name()));
                group.put("merchantActive", merchantActive);
                group.put("lines", lines);
                group.put("mixedProgress", mixedProgress);
                group.put("selectedCount", selectedCount);
                group.put("selectedGoodsCents", selectedGoodsCents);
                group.put("canCheckout", selectedCount > 0 && selectedCount <= 50 && allSelectedValid);
                groups.add(group);
            }
            var result = new LinkedHashMap<String, Object>();
            result.put("id", cart.id());
            result.put("version", cart.version());
            result.put("ownerId", cart.ownerId());
            result.put("items", cart.items());
            result.put("merchantGroups", groups);
            return result;
        });
    }

    private List<Map<String, Object>> enabledPickupPoints(ReadRepository tx, String merchantId) {
        var points = new ArrayList<Map<String, Object>>();
        String cursor = null;
        do {
            var page = tx.query(PickupPoint.class, new Repository.Query(null, merchantId, "ACTIVE", cursor, 100));
            for (var point : page) {
                if (!point.enabled()) {
                    continue;
                }
                var row = new LinkedHashMap<String, Object>();
                row.put("id", point.id());
                row.put("merchantId", point.merchantId());
                row.put("name", point.name());
                row.put("address", point.address());
                row.put("contactPhone", point.contactPhone());
                row.put("businessHours", point.businessHours());
                points.add(row);
            }
            cursor = page.size() == 100 ? page.get(page.size() - 1).id() : null;
        } while (cursor != null);
        return points;
    }

    private static String blank(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private static boolean dropshipSupplierActive(ReadRepository tx, String merchantId,
            FulfillmentMode fulfillmentMode, String supplierId) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return true;
        }
        return tx.find(Supplier.class, supplierId)
                .map(sup -> sup.merchantId().equals(merchantId) && sup.active())
                .orElse(false);
    }
}
