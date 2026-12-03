package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.merchant.model.valobj.MerchantState;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.aggregate.Category;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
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

    record LegacyAvailability(InventoryItem stock, Map<String, Object> row) {}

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
        var result = publicView(tx, listing, legacyAvailability);
        require(result != null, CommonErrorCode.NOT_FOUND);
        applyLegacyAvailability(tx, legacyAvailability);
        result.put("pickupPoints", enabledPickupPoints(tx, listing.merchantId()));
        if (listing.sceneEnum() == MarketScene.WHOLESALE) {
            String spuId = (String) result.get("spuId");
            result.put("siblingSkus", hydrateSiblingSkus(tx, listing, merchant, spuId));
        }
        return result;
    }

    Map<String, Object> publicView(
            ReadRepository tx, Listing listing, List<LegacyAvailability> legacyAvailability) {
        if (listing.stateEnum() != ListingState.PUBLISHED || !runtime.settings().isSceneEnabled(listing.scene())) {
            return null;
        }
        var stock = tx.get(InventoryItem.class, listing.stockId());
        var merchant = tx.get(Merchant.class, listing.merchantId());
        if (merchant.stateEnum() != MerchantState.ACTIVE
                || !runtime.settings().isSellerTypeAllowed(merchant.sellerType())) {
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
        result.put("availability", availabilityState(stock));
        if (listing.sceneEnum() == MarketScene.CLEARANCE) {
            return hydrateClearanceView(tx, listing, merchant, stock, result, legacyAvailability);
        }
        return hydrateWholesaleView(tx, listing, merchant, result);
    }

    void applyLegacyAvailability(ReadRepository tx, List<LegacyAvailability> candidates) {
        if (candidates.isEmpty()) {
            return;
        }
        var paused = LegacyStockReview.pausedStockIds(
                tx, candidates.stream().map(LegacyAvailability::stock).toList());
        for (var candidate : candidates) {
            if (paused.contains(candidate.stock().id())) {
                candidate.row().put("available", 0);
                candidate.row().put("availability", "PAUSED");
            }
        }
    }

    List<Map<String, Object>> enabledPickupPoints(ReadRepository tx, String merchantId) {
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

    static boolean dropshipSupplierActive(
            ReadRepository tx, String merchantId, FulfillmentMode fulfillmentMode, String supplierId) {
        if (fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP) {
            return true;
        }
        return tx.find(Supplier.class, supplierId)
                .map(supplier -> supplier.merchantId().equals(merchantId) && supplier.active())
                .orElse(false);
    }

    private Map<String, Object> hydrateClearanceView(
            ReadRepository tx,
            Listing listing,
            Merchant merchant,
            InventoryItem stock,
            Map<String, Object> result,
            List<LegacyAvailability> legacyAvailability) {
        var lot = tx.get(ClearanceLot.class, listing.targetId());
        if (listing.contentVersion() != lot.version()
                || !runtime.now().isBefore(lot.expiresAt())
                || !merchant.categories().contains(lot.category())
                || !runtime.validation().categoryAllowed(tx, lot.category(), "CLEARANCE")
                || !dropshipSupplierActive(tx, listing.merchantId(), lot.fulfillmentMode(), lot.supplierId())) {
            return null;
        }
        if (stock.legacySnapshot() && !stock.replenishable()) {
            legacyAvailability.add(new LegacyAvailability(stock, result));
        }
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
        return result;
    }

    private Map<String, Object> hydrateWholesaleView(
            ReadRepository tx, Listing listing, Merchant merchant, Map<String, Object> result) {
        var offer = tx.get(WholesaleOffer.class, listing.targetId());
        if (listing.contentVersion() != offer.version()
                || !merchant.categories().contains(offer.category())
                || !runtime.validation().categoryAllowed(tx, offer.category(), "WHOLESALE")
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
            result.put("mixedPolicy", tx.get(MixedBatchPolicy.class, offer.mixedGroupId()));
        }
        result.put("description", offer.description());
        result.put("images", offer.images());
        result.put("deliveryMethods", offer.deliveryMethods().stream().map(Enum::name).sorted().toList());
        result.put("deliveryFeeCents", offer.deliveryFeeCents());
        result.put("fulfillmentMode", offer.fulfillmentMode().name());
        result.put("contentVersion", offer.version());
        return result;
    }

    private List<Map<String, Object>> hydrateSiblingSkus(
            CatalogReadRepository tx, Listing listing, Merchant merchant, String spuId) {
        var siblingIds = new ArrayList<String>();
        String siblingCursor = null;
        while (siblingIds.size() < MAX_SIBLING_SKUS) {
            int batchLimit = Math.min(100, MAX_SIBLING_SKUS - siblingIds.size());
            var pageIds = tx.searchCatalogIds(new CatalogReadRepository.CatalogQuery(
                    "WHOLESALE",
                    null,
                    listing.merchantId(),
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
        var siblingListings = tx.findAll(Listing.class, siblingIds);
        var targetIds = siblingListings.values().stream().map(Listing::targetId).toList();
        var stockIds = siblingListings.values().stream().map(Listing::stockId).toList();
        var offers = tx.findAll(WholesaleOffer.class, targetIds);
        var stocks = tx.findAll(InventoryItem.class, stockIds);
        var siblings = new ArrayList<Map<String, Object>>();
        for (String siblingId : siblingIds) {
            var siblingListing = siblingListings.get(siblingId);
            if (siblingListing == null) {
                continue;
            }
            var offer = offers.get(siblingListing.targetId());
            var stock = stocks.get(siblingListing.stockId());
            if (offer == null
                    || stock == null
                    || siblingListing.stateEnum() != ListingState.PUBLISHED
                    || siblingListing.contentVersion() != offer.version()) {
                continue;
            }
            if (!merchant.categories().contains(offer.category())
                    || !runtime.validation().categoryAllowed(tx, offer.category(), "WHOLESALE")
                    || !dropshipSupplierActive(
                            tx, listing.merchantId(), offer.fulfillmentMode(), offer.supplierId())) {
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
            row.put("availability", availabilityState(stock));
            siblings.add(row);
        }
        siblings.sort(Comparator.comparing((Map<String, Object> row) -> (String) row.get("skuCode"))
                .thenComparing(row -> (String) row.get("listingId")));
        return siblings;
    }

    private static String availabilityState(InventoryItem stock) {
        return stock.available() > 0 ? "AVAILABLE" : stock.reserved() > 0 ? "RESERVED" : "SOLD_OUT";
    }
}
