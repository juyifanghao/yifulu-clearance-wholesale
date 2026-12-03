package com.yifulu.market.cases;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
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
    private static final String STATUS_OK = "OK";
    private static final String STATUS_UNPUBLISHED = "UNPUBLISHED";
    private static final String UNAVAILABLE_LINE_TITLE = "已失效商品";

    private sealed interface CartLineView permits PricedCartLine, UnavailableCartLine {
        String listingId();

        String merchantId();

        int quantity();

        long seenVersion();

        boolean selected();

        String title();

        boolean purchasable();

        String statusCode();
    }

    private record UnavailableCartLine(
            String listingId,
            String merchantId,
            int quantity,
            long seenVersion,
            boolean selected,
            String title,
            boolean purchasable,
            String statusCode) implements CartLineView {
        static UnavailableCartLine of(String merchantId, Cart.Item item) {
            return new UnavailableCartLine(
                    item.listingId(),
                    merchantId,
                    item.quantity(),
                    item.seenVersion(),
                    Boolean.TRUE.equals(item.selected()),
                    UNAVAILABLE_LINE_TITLE,
                    false,
                    STATUS_UNPUBLISHED);
        }
    }

    private record PricedCartLine(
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
            boolean purchasable,
            boolean versionChanged,
            String statusCode) implements CartLineView {
        boolean isCheckoutReady() {
            return STATUS_OK.equals(statusCode);
        }
    }

    private record MixedBatchProgress(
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

    private record MixedBatchEvaluation(
            List<MixedBatchProgress> mixedProgress,
            Map<String, MixedBatchPolicy> satisfiedPolicies,
            Map<String, List<WholesaleOffer>> selectedGroupOffers) {}

    private record MerchantGroupView(
            String merchantId,
            String merchantName,
            String sellerType,
            boolean merchantActive,
            List<CartLineView> lines,
            List<MixedBatchProgress> mixedProgress,
            int selectedCount,
            long selectedGoodsCents,
            boolean canCheckout) {}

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
        var groups = byMerchant.entrySet().stream()
                .map(entry -> exportMerchantGroup(projectMerchantGroup(tx, entry.getKey(), entry.getValue())))
                .toList();
        var result = new LinkedHashMap<String, Object>();
        result.put("id", cart.id());
        result.put("version", cart.version());
        result.put("ownerId", cart.ownerId());
        result.put("items", cart.items());
        result.put("merchantGroups", groups);
        return result;
    }

    private MerchantGroupView projectMerchantGroup(
            ReadRepository tx, String merchantId, List<Cart.Item> merchantItems) {
        Optional<Merchant> merchant = tx.find(Merchant.class, merchantId);
        boolean merchantActive = merchant.isPresent() && merchant.get().isActive();
        String merchantName = tx.find(Storefront.class, merchantId)
                .map(Storefront::shopName)
                .orElseGet(() -> merchant.map(Merchant::legalName).orElse(merchantId));
        MixedBatchEvaluation mixedEvaluation = evaluateMixedGroups(
                tx, merchantId, merchant, merchantActive, merchantItems);

        var lines = new ArrayList<CartLineView>(merchantItems.size());
        int selectedCount = 0;
        long selectedGoodsCents = 0;
        boolean allSelectedValid = true;
        for (var item : merchantItems) {
            CartLineView line = projectLine(tx, merchantId, merchant, merchantActive, item, mixedEvaluation);
            if (line instanceof PricedCartLine priced) {
                if (priced.selected()) {
                    selectedCount++;
                    selectedGoodsCents = Checks.addAmount(selectedGoodsCents, priced.lineSubtotalCents());
                    if (!priced.isCheckoutReady()) {
                        allSelectedValid = false;
                    }
                }
            } else if (line.selected()) {
                allSelectedValid = false;
            }
            lines.add(line);
        }

        String sellerType = merchant
                .map(groupMerchant -> groupMerchant.sellerType().name())
                .orElse(SellerType.MERCHANT.name());
        return new MerchantGroupView(
                merchantId,
                merchantName,
                sellerType,
                merchantActive,
                lines,
                mixedEvaluation.mixedProgress(),
                selectedCount,
                selectedGoodsCents,
                selectedCount > 0 && selectedCount <= MAX_CHECKOUT_LINES && allSelectedValid);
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
            Optional<Listing> listing = tx.find(Listing.class, item.listingId());
            Optional<WholesaleOffer> offer = listing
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
        var mixedProgress = new ArrayList<MixedBatchProgress>();
        var satisfiedPolicies = new HashMap<String, MixedBatchPolicy>();
        for (var group : selectedGroupOffers.entrySet()) {
            Optional<MixedBatchPolicy> policyOptional = tx.find(MixedBatchPolicy.class, group.getKey());
            if (policyOptional.isEmpty() || !policyOptional.get().enabled()) {
                continue;
            }
            MixedBatchPolicy policy = policyOptional.get();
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
            long shortfall = satisfied ? 0L : Math.max(0L, policy.minimum() - current);
            mixedProgress.add(new MixedBatchProgress(
                    policy.id(),
                    policy.thresholdType(),
                    policy.minimum(),
                    current,
                    shortfall,
                    satisfied,
                    policy.waiveSkuMinimum(),
                    skuMinimumWaived,
                    policy.quantityUnit(),
                    unitConflict));
        }
        return new MixedBatchEvaluation(mixedProgress, satisfiedPolicies, selectedGroupOffers);
    }

    private CartLineView projectLine(
            ReadRepository tx,
            String merchantId,
            Optional<Merchant> merchant,
            boolean merchantActive,
            Cart.Item item,
            MixedBatchEvaluation mixedEvaluation) {
        Optional<Listing> listingOptional = tx.find(Listing.class, item.listingId());
        Optional<WholesaleOffer> offerOptional = listingOptional
                .filter(listing -> listing.sceneEnum() == MarketScene.WHOLESALE)
                .flatMap(listing -> tx.find(WholesaleOffer.class, listing.targetId()));
        Optional<InventoryItem> stockOptional = listingOptional
                .flatMap(listing -> tx.find(InventoryItem.class, listing.stockId()));
        if (offerOptional.isEmpty() || listingOptional.isEmpty() || stockOptional.isEmpty()) {
            return UnavailableCartLine.of(merchantId, item);
        }
        WholesaleOffer offer = offerOptional.get();
        Listing listing = listingOptional.get();
        InventoryItem stock = stockOptional.get();
        boolean published = merchantActive && listing.stateEnum() == ListingState.PUBLISHED;
        boolean categoryAllowed = merchant.isPresent()
                && merchant.get().categories().contains(offer.category())
                && runtime.validation().categoryAllowed(tx, offer.category(), "WHOLESALE");
        boolean supplierActive = CatalogDetailHydrator.dropshipSupplierActive(
                tx, merchantId, offer.fulfillmentMode(), offer.supplierId());
        WholesaleOffer.Tier matchedTier = offer.matchedTier(item.quantity());
        long unitCents = matchedTier.unitPriceCents();
        long subtotal = Checks.multiplyAmount(unitCents, item.quantity());
        var satisfiedPolicies = mixedEvaluation.satisfiedPolicies();
        var selectedGroupOffers = mixedEvaluation.selectedGroupOffers();
        boolean selected = Boolean.TRUE.equals(item.selected());
        boolean waive = !offer.mixedGroupId().isBlank()
                && selected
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
        boolean purchasable = published
                && categoryAllowed
                && supplierActive
                && sceneEnabled
                && sellerTypeAllowed
                && stock.available() >= item.quantity();
        return new PricedCartLine(
                item.listingId(),
                merchantId,
                item.quantity(),
                item.seenVersion(),
                selected,
                offer.title(),
                offer.skuCode(),
                offer.spuId(),
                offer.specs(),
                offer.unit(),
                offer.minOrderQty(),
                offer.purchaseStep(),
                matchedTier.threshold(),
                unitCents,
                subtotal,
                stock.available(),
                offer.mixedGroupId(),
                purchasable,
                offer.version() != item.seenVersion(),
                status);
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
            return STATUS_UNPUBLISHED;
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
        return STATUS_OK;
    }

    private static Map<String, Object> exportMerchantGroup(MerchantGroupView group) {
        var groupFields = new LinkedHashMap<String, Object>();
        groupFields.put("merchantId", group.merchantId());
        groupFields.put("merchantName", group.merchantName());
        groupFields.put("sellerType", group.sellerType());
        groupFields.put("merchantActive", group.merchantActive());
        groupFields.put("lines", group.lines().stream().map(CartViewProjector::exportLine).toList());
        groupFields.put(
                "mixedProgress",
                group.mixedProgress().stream().map(CartViewProjector::exportMixedProgress).toList());
        groupFields.put("selectedCount", group.selectedCount());
        groupFields.put("selectedGoodsCents", group.selectedGoodsCents());
        groupFields.put("canCheckout", group.canCheckout());
        return groupFields;
    }

    private static Map<String, Object> exportLine(CartLineView line) {
        var row = new LinkedHashMap<String, Object>();
        row.put("listingId", line.listingId());
        row.put("merchantId", line.merchantId());
        row.put("quantity", line.quantity());
        row.put("seenVersion", line.seenVersion());
        row.put("selected", line.selected());
        row.put("title", line.title());
        if (line instanceof PricedCartLine priced) {
            row.put("skuCode", priced.skuCode());
            row.put("spuId", priced.spuId());
            row.put("specs", priced.specs());
            row.put("unit", priced.unit());
            row.put("minOrderQty", priced.minOrderQty());
            row.put("purchaseStep", priced.purchaseStep());
            row.put("matchedTierThreshold", priced.matchedTierThreshold());
            row.put("unitPriceCents", priced.unitPriceCents());
            row.put("lineSubtotalCents", priced.lineSubtotalCents());
            row.put("available", priced.available());
            row.put("mixedGroupId", priced.mixedGroupId());
            row.put("purchasable", priced.purchasable());
            row.put("versionChanged", priced.versionChanged());
            row.put("statusCode", priced.statusCode());
            return row;
        }
        row.put("purchasable", line.purchasable());
        row.put("statusCode", line.statusCode());
        return row;
    }

    private static Map<String, Object> exportMixedProgress(MixedBatchProgress progress) {
        var progressFields = new LinkedHashMap<String, Object>();
        progressFields.put("mixedGroupId", progress.mixedGroupId());
        progressFields.put("thresholdType", progress.thresholdType());
        progressFields.put("minimum", progress.minimum());
        progressFields.put("current", progress.current());
        progressFields.put("shortfall", progress.shortfall());
        progressFields.put("satisfied", progress.satisfied());
        progressFields.put("waiveSkuMinimum", progress.waiveSkuMinimum());
        progressFields.put("skuMinimumWaived", progress.skuMinimumWaived());
        progressFields.put("quantityUnit", progress.quantityUnit());
        progressFields.put("unitConflict", progress.unitConflict());
        return progressFields;
    }
}
