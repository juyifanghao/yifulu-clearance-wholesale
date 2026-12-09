package com.yifulu.market.cases;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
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
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/** 买家进货车视图与批发阶梯价/混批门槛预检投影。 */
final class CartViewProjector {
    private static final int MAX_CHECKOUT_LINES = 50;
    private static final String UNAVAILABLE_LINE_TITLE = "已失效商品";

    enum CartLineStatus {
        OK, SCENE_NOT_ENABLED, MERCHANT_INACTIVE, SELLER_TYPE_NOT_ENABLED, UNPUBLISHED, CATEGORY_NOT_ALLOWED, SUPPLIER_DISABLED, OUT_OF_STOCK, MIXED_THRESHOLD_NOT_MET, BELOW_MINIMUM, INVALID_PURCHASE_STEP
    }

    private record ResolvedCartItem(
            Cart.Item item,
            Listing listing,
            WholesaleOffer offer,
            InventoryItem stock,
            boolean published,
            boolean categoryAllowed,
            boolean supplierActive) {
        boolean eligibleForMixedGroup() {
            return listing != null && offer != null && published && categoryAllowed && supplierActive;
        }

        boolean hasCompleteFacts() {
            return listing != null && offer != null && stock != null;
        }
    }

    private record MixedBatchEvaluation(
            List<CatalogQueryService.MixedBatchProgressView> mixedProgress,
            Map<String, MixedBatchPolicy> satisfiedPolicies,
            Map<String, List<WholesaleOffer>> selectedGroupOffers) {
        boolean waivesSkuMinimum(WholesaleOffer offer, boolean selected) {
            if (offer.mixedGroupId().isBlank() || !selected) {
                return false;
            }
            MixedBatchPolicy policy = satisfiedPolicies.get(offer.mixedGroupId());
            if (policy == null) {
                return false;
            }
            int selectedSkuCount = selectedGroupOffers.getOrDefault(offer.mixedGroupId(), List.of()).size();
            return policy.waivesSkuMinimumFor(selectedSkuCount);
        }
    }

    private final ReadOnlyCaseRuntime runtime;

    CartViewProjector(CaseSupport caseSupport) {
        this((ReadOnlyCaseRuntime) caseSupport);
    }

    CartViewProjector(ReadOnlyCaseRuntime runtime) {
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    CatalogQueryService.CartView project(ReadRepository tx, Cart cart) {
        var byMerchant = new LinkedHashMap<String, List<Cart.Item>>();
        for (var item : cart.items()) {
            byMerchant.computeIfAbsent(item.merchantId(), ignored -> new ArrayList<>()).add(item);
        }
        var groups = byMerchant.entrySet().stream()
                .map(entry -> projectMerchantGroup(tx, entry.getKey(), entry.getValue()))
                .toList();
        return new CatalogQueryService.CartView(cart.id(), cart.version(), cart.ownerId(), cart.items(), groups);
    }

    private CatalogQueryService.CartMerchantGroupView projectMerchantGroup(
            ReadRepository tx, String merchantId, List<Cart.Item> merchantItems) {
        Optional<Merchant> merchant = tx.find(Merchant.class, merchantId);
        boolean merchantActive = merchant.isPresent() && merchant.get().isActive();
        String merchantName = tx.find(Storefront.class, merchantId)
                .map(Storefront::shopName)
                .orElseGet(() -> merchant.map(Merchant::legalName).orElse(merchantId));
        List<ResolvedCartItem> resolvedItems = resolveMerchantItems(tx, merchantId, merchant, merchantActive,
                merchantItems);
        MixedBatchEvaluation mixedEvaluation = evaluateMixedGroups(tx, resolvedItems);
        boolean sceneEnabled = runtime.settings().isSceneEnabled(MarketScene.WHOLESALE.name());
        boolean sellerTypeAllowed = merchant.isPresent()
                && runtime.settings().isSellerTypeAllowed(merchant.get().sellerType());

        var lines = new ArrayList<CatalogQueryService.CartLineView>(resolvedItems.size());
        int selectedCount = 0;
        long selectedGoodsCents = 0;
        boolean allSelectedValid = true;
        for (var resolved : resolvedItems) {
            CatalogQueryService.CartLineView line = projectLine(
                    merchantId, merchantActive, sceneEnabled, sellerTypeAllowed, resolved, mixedEvaluation);
            if (line instanceof CatalogQueryService.PricedCartLineView priced
                    && priced.selected()
                    && !isStructurallyUnavailable(priced.statusCode())) {
                selectedCount++;
                selectedGoodsCents = Checks.addAmount(selectedGoodsCents, priced.lineSubtotalCents());
                if (!CartLineStatus.OK.name().equals(priced.statusCode())) {
                    allSelectedValid = false;
                }
            }
            lines.add(line);
        }

        boolean deliveryConflict = hasSelectedDeliveryConflict(lines);
        String sellerType = merchant
                .map(groupMerchant -> groupMerchant.sellerType().name())
                .orElse(SellerType.MERCHANT.name());
        return new CatalogQueryService.CartMerchantGroupView(
                merchantId,
                merchantName,
                sellerType,
                merchantActive,
                lines,
                mixedEvaluation.mixedProgress(),
                selectedCount,
                selectedGoodsCents,
                selectedCount > 0
                        && selectedCount <= MAX_CHECKOUT_LINES
                        && allSelectedValid
                        && !deliveryConflict);
    }

    private static boolean isStructurallyUnavailable(String statusCode) {
        return CartLineStatus.UNPUBLISHED.name().equals(statusCode)
                || CartLineStatus.MERCHANT_INACTIVE.name().equals(statusCode)
                || CartLineStatus.SCENE_NOT_ENABLED.name().equals(statusCode)
                || CartLineStatus.SELLER_TYPE_NOT_ENABLED.name().equals(statusCode)
                || CartLineStatus.CATEGORY_NOT_ALLOWED.name().equals(statusCode)
                || CartLineStatus.SUPPLIER_DISABLED.name().equals(statusCode);
    }

    private static boolean hasSelectedDeliveryConflict(List<CatalogQueryService.CartLineView> lines) {
        Set<String> intersection = null;
        int constrainedCount = 0;
        for (var line : lines) {
            if (!(line instanceof CatalogQueryService.PricedCartLineView priced)) {
                continue;
            }
            if (!priced.selected() || !CartLineStatus.OK.name().equals(priced.statusCode())) {
                continue;
            }
            List<String> methods = priced.deliveryMethods();
            if (methods == null || methods.isEmpty()) {
                continue;
            }
            constrainedCount++;
            if (intersection == null) {
                intersection = new LinkedHashSet<>(methods);
            } else {
                intersection.retainAll(methods);
            }
        }
        return constrainedCount >= 2 && intersection != null && intersection.isEmpty();
    }

    private List<ResolvedCartItem> resolveMerchantItems(
            ReadRepository tx,
            String merchantId,
            Optional<Merchant> merchant,
            boolean merchantActive,
            List<Cart.Item> merchantItems) {
        var resolved = new ArrayList<ResolvedCartItem>(merchantItems.size());
        for (var item : merchantItems) {
            resolved.add(resolveItem(tx, merchantId, merchant, merchantActive, item));
        }
        return resolved;
    }

    private ResolvedCartItem resolveItem(
            ReadRepository tx,
            String merchantId,
            Optional<Merchant> merchant,
            boolean merchantActive,
            Cart.Item item) {
        Optional<Listing> listingOptional = tx.find(Listing.class, item.listingId());
        Optional<WholesaleOffer> offerOptional = listingOptional
                .filter(listing -> listing.sceneEnum() == MarketScene.WHOLESALE)
                .flatMap(listing -> tx.find(WholesaleOffer.class, listing.targetId()));
        if (listingOptional.isEmpty() || offerOptional.isEmpty()) {
            return new ResolvedCartItem(item, null, null, null, false, false, false);
        }
        Listing listing = listingOptional.get();
        WholesaleOffer offer = offerOptional.get();
        InventoryItem stock = tx.find(InventoryItem.class, listing.stockId()).orElse(null);
        boolean published = merchantActive && listing.isPublished();
        boolean categoryAllowed = merchant.isPresent()
                && merchant.get().categories().contains(offer.category())
                && runtime.validation().categoryAllowed(tx, offer.category(), MarketScene.WHOLESALE.name());
        boolean supplierActive = CatalogDetailHydrator.dropshipSupplierActive(
                tx, merchantId, offer.fulfillmentMode(), offer.supplierId());
        return new ResolvedCartItem(item, listing, offer, stock, published, categoryAllowed, supplierActive);
    }

    private MixedBatchEvaluation evaluateMixedGroups(ReadRepository tx, List<ResolvedCartItem> resolvedItems) {
        var selectedGroupOffers = new LinkedHashMap<String, List<WholesaleOffer>>();
        var selectedQuantity = new HashMap<String, Integer>();
        for (var resolved : resolvedItems) {
            if (!Boolean.TRUE.equals(resolved.item().selected()) || !resolved.eligibleForMixedGroup()) {
                continue;
            }
            WholesaleOffer offer = resolved.offer();
            selectedQuantity.put(offer.id(), resolved.item().quantity());
            if (!offer.mixedGroupId().isBlank()) {
                selectedGroupOffers
                        .computeIfAbsent(offer.mixedGroupId(), ignored -> new ArrayList<>())
                        .add(offer);
            }
        }
        var mixedProgress = new ArrayList<CatalogQueryService.MixedBatchProgressView>();
        var satisfiedPolicies = new HashMap<String, MixedBatchPolicy>();
        for (var group : selectedGroupOffers.entrySet()) {
            Optional<MixedBatchPolicy> policyOptional = tx.find(MixedBatchPolicy.class, group.getKey());
            if (policyOptional.isEmpty() || !policyOptional.get().enabled()) {
                continue;
            }
            MixedBatchPolicy policy = policyOptional.get();
            CatalogQueryService.MixedBatchProgressView progress = evaluateMixedPolicy(
                    policy, group.getValue(), selectedQuantity);
            if (progress.satisfied()) {
                satisfiedPolicies.put(policy.id(), policy);
            }
            mixedProgress.add(progress);
        }
        return new MixedBatchEvaluation(mixedProgress, satisfiedPolicies, selectedGroupOffers);
    }

    private static CatalogQueryService.MixedBatchProgressView evaluateMixedPolicy(
            MixedBatchPolicy policy, List<WholesaleOffer> groupOffers, Map<String, Integer> selectedQuantity) {
        long current = 0;
        boolean unitConflict = false;
        for (var offer : groupOffers) {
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
        boolean skuMinimumWaived = satisfied && policy.waivesSkuMinimumFor(groupOffers.size());
        long shortfall = satisfied ? 0L : Math.max(0L, policy.minimum() - current);
        return new CatalogQueryService.MixedBatchProgressView(
                policy.id(),
                policy.thresholdType(),
                policy.minimum(),
                current,
                shortfall,
                satisfied,
                policy.waiveSkuMinimum(),
                skuMinimumWaived,
                policy.quantityUnit(),
                unitConflict);
    }

    private static CatalogQueryService.CartLineView projectLine(
            String merchantId,
            boolean merchantActive,
            boolean sceneEnabled,
            boolean sellerTypeAllowed,
            ResolvedCartItem resolved,
            MixedBatchEvaluation mixedEvaluation) {
        Cart.Item item = resolved.item();
        if (!resolved.hasCompleteFacts()) {
            return new CatalogQueryService.UnavailableCartLineView(
                    item.listingId(),
                    merchantId,
                    item.quantity(),
                    item.seenVersion(),
                    Boolean.TRUE.equals(item.selected()),
                    UNAVAILABLE_LINE_TITLE,
                    false,
                    CartLineStatus.UNPUBLISHED.name());
        }
        WholesaleOffer offer = resolved.offer();
        InventoryItem stock = resolved.stock();
        WholesaleOffer.Tier matchedTier = offer.matchedTier(item.quantity());
        long unitCents = matchedTier.unitPriceCents();
        long subtotal = Checks.multiplyAmount(unitCents, item.quantity());
        boolean selected = Boolean.TRUE.equals(item.selected());
        boolean waive = mixedEvaluation.waivesSkuMinimum(offer, selected);
        CartLineStatus status = resolveLineStatus(
                sceneEnabled,
                merchantActive,
                sellerTypeAllowed,
                resolved,
                mixedEvaluation.satisfiedPolicies(),
                waive);
        boolean purchasable = resolved.published()
                && resolved.categoryAllowed()
                && resolved.supplierActive()
                && sceneEnabled
                && sellerTypeAllowed
                && stock.available() >= item.quantity();
        return new CatalogQueryService.PricedCartLineView(
                item.listingId(), merchantId, item.quantity(), item.seenVersion(), selected,
                offer.title(), offer.skuCode(), offer.spuId(), offer.specs(), offer.unit(),
                offer.minOrderQty(), offer.purchaseStep(), matchedTier.threshold(), unitCents, subtotal,
                stock.available(), offer.mixedGroupId(), purchasable, offer.version() != item.seenVersion(),
                status.name(), sortedDeliveryMethods(offer));
    }

    private static List<String> sortedDeliveryMethods(WholesaleOffer offer) {
        return offer.deliveryMethods().stream().map(Enum::name).sorted().toList();
    }

    private static CartLineStatus resolveLineStatus(
            boolean sceneEnabled,
            boolean merchantActive,
            boolean sellerTypeAllowed,
            ResolvedCartItem resolved,
            Map<String, MixedBatchPolicy> satisfiedPolicies,
            boolean waive) {
        if (!sceneEnabled) {
            return CartLineStatus.SCENE_NOT_ENABLED;
        }
        if (!merchantActive) {
            return CartLineStatus.MERCHANT_INACTIVE;
        }
        if (!sellerTypeAllowed) {
            return CartLineStatus.SELLER_TYPE_NOT_ENABLED;
        }
        if (!resolved.published()) {
            return CartLineStatus.UNPUBLISHED;
        }
        if (!resolved.categoryAllowed()) {
            return CartLineStatus.CATEGORY_NOT_ALLOWED;
        }
        if (!resolved.supplierActive()) {
            return CartLineStatus.SUPPLIER_DISABLED;
        }
        Cart.Item item = resolved.item();
        WholesaleOffer offer = resolved.offer();
        if (resolved.stock().available() < item.quantity()) {
            return CartLineStatus.OUT_OF_STOCK;
        }
        if (!offer.mixedGroupId().isBlank()
                && Boolean.TRUE.equals(item.selected())
                && !satisfiedPolicies.containsKey(offer.mixedGroupId())) {
            return CartLineStatus.MIXED_THRESHOLD_NOT_MET;
        }
        if (!waive && item.quantity() < offer.minOrderQty()) {
            return CartLineStatus.BELOW_MINIMUM;
        }
        if (!offer.isValidStep(item.quantity(), waive)) {
            return CartLineStatus.INVALID_PURCHASE_STEP;
        }
        return CartLineStatus.OK;
    }
}
