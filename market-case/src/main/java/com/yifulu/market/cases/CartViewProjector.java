package com.yifulu.market.cases;

import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.SellerType;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.Checks;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

/** 买家进货车视图与批发阶梯价/混批门槛预检投影。 */
final class CartViewProjector {
    private static final int MAX_CHECKOUT_LINES = 50;

    private record MixedBatchEvaluation(
            List<Map<String, Object>> mixedProgress,
            Map<String, MixedBatchPolicy> satisfiedPolicies,
            Map<String, List<WholesaleOffer>> selectedGroupOffers) {}

    private final ReadOnlyCaseRuntime runtime;

    CartViewProjector(CaseSupport caseSupport) {
        this((ReadOnlyCaseRuntime) caseSupport);
    }

    CartViewProjector(ReadOnlyCaseRuntime runtime) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    Map<String, Object> project(ReadRepository tx, Cart cart) {
        var byMerchant = new LinkedHashMap<String, List<Cart.Item>>();
        for (var item : cart.items()) {
            byMerchant.computeIfAbsent(item.merchantId(), ignored -> new ArrayList<>()).add(item);
        }
        var groups = new ArrayList<Map<String, Object>>(byMerchant.size());
        for (var entry : byMerchant.entrySet()) {
            groups.add(projectMerchantGroup(tx, entry.getKey(), entry.getValue()));
        }
        var result = new LinkedHashMap<String, Object>();
        result.put("id", cart.id());
        result.put("version", cart.version());
        result.put("ownerId", cart.ownerId());
        result.put("items", cart.items());
        result.put("merchantGroups", groups);
        return result;
    }

    private Map<String, Object> projectMerchantGroup(
            ReadRepository tx, String merchantId, List<Cart.Item> merchantItems) {
        var merchant = tx.find(Merchant.class, merchantId);
        boolean merchantActive = merchant.isPresent() && merchant.get().isActive();
        String merchantName = tx.find(Storefront.class, merchantId)
                .map(Storefront::shopName)
                .orElseGet(() -> merchant.map(Merchant::legalName).orElse(merchantId));
        var mixedEvaluation = evaluateMixedGroups(tx, merchantId, merchant, merchantActive, merchantItems);

        var lines = new ArrayList<Map<String, Object>>(merchantItems.size());
        int selectedCount = 0;
        long selectedGoodsCents = 0;
        boolean allSelectedValid = true;
        for (var item : merchantItems) {
            var listingOptional = tx.find(Listing.class, item.listingId());
            var offerOptional = listingOptional
                    .filter(listing -> listing.sceneEnum() == MarketScene.WHOLESALE)
                    .flatMap(listing -> tx.find(WholesaleOffer.class, listing.targetId()));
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
            long subtotal = populateLine(
                    tx, merchantId, merchant, merchantActive, item, listing, offer, stock, mixedEvaluation, row);
            if (Boolean.TRUE.equals(item.selected())) {
                selectedCount++;
                selectedGoodsCents = Checks.addAmount(selectedGoodsCents, subtotal);
                if (!"OK".equals(row.get("statusCode"))) {
                    allSelectedValid = false;
                }
            }
            lines.add(row);
        }

        var group = new LinkedHashMap<String, Object>();
        group.put("merchantId", merchantId);
        group.put("merchantName", merchantName);
        group.put(
                "sellerType",
                merchant.map(groupMerchant -> groupMerchant.sellerType().name()).orElse(SellerType.MERCHANT.name()));
        group.put("merchantActive", merchantActive);
        group.put("lines", lines);
        group.put("mixedProgress", mixedEvaluation.mixedProgress());
        group.put("selectedCount", selectedCount);
        group.put("selectedGoodsCents", selectedGoodsCents);
        group.put("canCheckout", selectedCount > 0 && selectedCount <= MAX_CHECKOUT_LINES && allSelectedValid);
        return group;
    }

    private MixedBatchEvaluation evaluateMixedGroups(
            ReadRepository tx,
            String merchantId,
            Optional<Merchant> merchant,
            boolean merchantActive,
            List<Cart.Item> merchantItems) {
        var selectedGroupOffers = new LinkedHashMap<String, List<WholesaleOffer>>();
        var selectedQuantity = new HashMap<String, Integer>();
        for (var item : merchantItems) {
            if (!Boolean.TRUE.equals(item.selected())) {
                continue;
            }
            var listing = tx.find(Listing.class, item.listingId());
            var offer = listing
                    .filter(lst -> lst.sceneEnum() == MarketScene.WHOLESALE)
                    .flatMap(lst -> tx.find(WholesaleOffer.class, lst.targetId()));
            if (merchantActive
                    && offer.isPresent()
                    && listing.isPresent()
                    && listing.get().isPublished()
                    && merchant.get().categories().contains(offer.get().category())
                    && runtime.validation().categoryAllowed(tx, offer.get().category(), "WHOLESALE")
                    && CatalogDetailHydrator.dropshipSupplierActive(
                            tx, merchantId, offer.get().fulfillmentMode(), offer.get().supplierId())) {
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
                if (policy.thresholdTypeEnum().isQuantity()) {
                    if (!policy.quantityUnit().equals(offer.unit())) {
                        unitConflict = true;
                    } else {
                        current = Checks.addAmount(current, quantity);
                    }
                } else {
                    current = Checks.addAmount(current, Checks.multiplyAmount(offer.tierPrice(quantity), quantity));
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
        return new MixedBatchEvaluation(mixedProgress, satisfiedPolicies, selectedGroupOffers);
    }

    private long populateLine(
            ReadRepository tx,
            String merchantId,
            Optional<Merchant> merchant,
            boolean merchantActive,
            Cart.Item item,
            Listing listing,
            WholesaleOffer offer,
            InventoryItem stock,
            MixedBatchEvaluation mixedEvaluation,
            Map<String, Object> row) {
        boolean published = merchantActive && listing.stateEnum() == ListingState.PUBLISHED;
        boolean categoryAllowed = merchant.isPresent()
                && merchant.get().categories().contains(offer.category())
                && runtime.validation().categoryAllowed(tx, offer.category(), "WHOLESALE");
        boolean supplierActive = CatalogDetailHydrator.dropshipSupplierActive(
                tx, merchantId, offer.fulfillmentMode(), offer.supplierId());
        long unitCents = offer.tierPrice(item.quantity());
        long subtotal = Checks.multiplyAmount(unitCents, item.quantity());
        var satisfiedPolicies = mixedEvaluation.satisfiedPolicies();
        var selectedGroupOffers = mixedEvaluation.selectedGroupOffers();
        boolean waive = !offer.mixedGroupId().isBlank()
                && Boolean.TRUE.equals(item.selected())
                && satisfiedPolicies.containsKey(offer.mixedGroupId())
                && satisfiedPolicies
                        .get(offer.mixedGroupId())
                        .waivesSkuMinimumFor(
                                selectedGroupOffers.getOrDefault(offer.mixedGroupId(), List.of()).size());
        boolean sceneEnabled = runtime.settings().isSceneEnabled("WHOLESALE");
        boolean sellerTypeAllowed = merchant.isPresent()
                && runtime.settings().isSellerTypeAllowed(merchant.get().sellerType());
        String status = resolveLineStatus(
                sceneEnabled,
                merchantActive,
                sellerTypeAllowed,
                published,
                categoryAllowed,
                supplierActive,
                stock,
                item,
                offer,
                satisfiedPolicies,
                waive);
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
        row.put(
                "purchasable",
                published
                        && categoryAllowed
                        && supplierActive
                        && sceneEnabled
                        && sellerTypeAllowed
                        && stock.available() >= item.quantity());
        row.put("versionChanged", offer.version() != item.seenVersion());
        row.put("statusCode", status);
        return subtotal;
    }

    private static String resolveLineStatus(
            boolean sceneEnabled,
            boolean merchantActive,
            boolean sellerTypeAllowed,
            boolean published,
            boolean categoryAllowed,
            boolean supplierActive,
            InventoryItem stock,
            Cart.Item item,
            WholesaleOffer offer,
            Map<String, MixedBatchPolicy> satisfiedPolicies,
            boolean waive) {
        if (!sceneEnabled) {
            return "SCENE_NOT_ENABLED";
        }
        if (!merchantActive) {
            return "MERCHANT_INACTIVE";
        }
        if (!sellerTypeAllowed) {
            return "SELLER_TYPE_NOT_ENABLED";
        }
        if (!published) {
            return "UNPUBLISHED";
        }
        if (!categoryAllowed) {
            return "CATEGORY_NOT_ALLOWED";
        }
        if (!supplierActive) {
            return "SUPPLIER_DISABLED";
        }
        if (stock.available() < item.quantity()) {
            return "OUT_OF_STOCK";
        }
        if (!offer.mixedGroupId().isBlank()
                && Boolean.TRUE.equals(item.selected())
                && !satisfiedPolicies.containsKey(offer.mixedGroupId())) {
            return "MIXED_THRESHOLD_NOT_MET";
        }
        if (!waive && item.quantity() < offer.minOrderQty()) {
            return "BELOW_MINIMUM";
        }
        if ((waive
                ? item.quantity() % offer.purchaseStep()
                : (item.quantity() - offer.minOrderQty()) % offer.purchaseStep()) != 0) {
            return "INVALID_PURCHASE_STEP";
        }
        return "OK";
    }
}
