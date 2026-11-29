package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.LinkedHashMap;
import java.util.List;
import static com.yifulu.market.types.BusinessException.require;

/** 批发进货车；清仓只允许直接购买。 */
public final class CartCases {
    private final CaseSupport caseSupport;

    public CartCases(CaseSupport support) {
        this.caseSupport = support;
    }

    public Cart cart(Actor buyer, String key, ScalarRequests.CartChange command) {
        return caseSupport.write(buyer, "ChangeCart", key, command, Cart.class, tx -> {
        }, tx -> {
            caseSupport.lockActiveUser(tx, buyer);
            var old = tx.findForUpdate(Cart.class, buyer.userId()).orElse(null);
            long version = old == null ? -1 : old.version();
            require(version == command.expectedVersion(), "VERSION_CONFLICT");
            String listingId = Checks.text(command.listingId(), "LISTING", 80);
            if (command.quantity() == 0) {
                var listingOpt = tx.find(Listing.class, listingId);
                if (listingOpt.isPresent() && listingOpt.get().scene().equals("CLEARANCE")) {
                    throw new BusinessException("CLEARANCE_DIRECT_BUY_ONLY");
                }
                Cart next = old == null
                        ? new Cart(buyer.userId(), 0, buyer.userId(), List.of())
                        : old.change(listingId, "", 0, 0L, null);
                tx.save(next, version);
                caseSupport.emit(tx, buyer, "CartUpdated", next);
                return next;
            }
            Checks.qty(command.quantity());
            Cart.Item existingItem = old == null
                    ? null
                    : old.items().stream().filter(it -> it.listingId().equals(listingId)).findFirst().orElse(null);
            Boolean resolvedSelected = command.selected() != null
                    ? command.selected()
                    : (existingItem != null ? existingItem.selected() : Boolean.TRUE);
            if (existingItem != null
                    && command.quantity() == existingItem.quantity()
                    && Boolean.FALSE.equals(resolvedSelected)) {
                var listingOpt = tx.find(Listing.class, listingId);
                if (listingOpt.isPresent() && listingOpt.get().scene().equals("CLEARANCE")) {
                    throw new BusinessException("CLEARANCE_DIRECT_BUY_ONLY");
                }
                long seenVer = listingOpt.map(Listing::contentVersion).orElse(existingItem.seenVersion());
                Cart next = old.change(
                        listingId, existingItem.merchantId(), existingItem.quantity(), seenVer, Boolean.FALSE);
                tx.save(next, version);
                caseSupport.emit(tx, buyer, "CartUpdated", next);
                return next;
            }
            var listing = tx.get(Listing.class, listingId);
            if (listing.scene().equals("CLEARANCE")) {
                caseSupport.requireSceneEnabled("CLEARANCE");
                throw new BusinessException("CLEARANCE_DIRECT_BUY_ONLY");
            }
            var offer = tx.get(WholesaleOffer.class, listing.targetId());
            caseSupport.requireSceneEnabled(listing.scene());
            listing.purchasable();
            var merchant = tx.get(Merchant.class, offer.merchantId());
            merchant.sell(offer.category());
            caseSupport.requireSellerTypeAllowed(merchant.sellerType());
            caseSupport.requireCategory(tx, offer.category(), "WHOLESALE");
            requireActiveDropshipSupplier(tx, offer);
            validateOfferQuantity(tx, offer, command.quantity());
            Cart next;
            if (old == null) {
                next = new Cart(
                        buyer.userId(),
                        0,
                        buyer.userId(),
                        List.of(new Cart.Item(
                                listing.id(),
                                offer.merchantId(),
                                command.quantity(),
                                listing.contentVersion(),
                                resolvedSelected)));
            } else {
                next = old.change(
                        listing.id(),
                        offer.merchantId(),
                        command.quantity(),
                        listing.contentVersion(),
                        command.selected());
            }
            tx.save(next, version);
            caseSupport.emit(tx, buyer, "CartUpdated", next);
            return next;
        }, (tx, committed) -> {
            caseSupport.owner(buyer, committed);
            if (command.quantity() > 0 && !Boolean.FALSE.equals(command.selected())) {
                caseSupport.requireSceneEnabled("WHOLESALE");
                var targetListing = tx.find(Listing.class, command.listingId());
                if (targetListing.isPresent()) {
                    caseSupport.requireSellerTypeAllowed(
                            tx.get(Merchant.class, targetListing.get().merchantId()).sellerType());
                    var targetOffer = tx.find(WholesaleOffer.class, targetListing.get().targetId());
                    if (targetOffer.isPresent()) {
                        caseSupport.requireCategory(tx, targetOffer.get().category(), "WHOLESALE");
                        requireActiveDropshipSupplier(tx, targetOffer.get());
                    }
                }
            }
        });
    }

    public Cart batchCart(Actor buyer, String key, ScalarRequests.CartBatchChange command) {
        return caseSupport.write(buyer, "BatchChangeCart", key, command, Cart.class, tx -> {
        }, tx -> {
            caseSupport.lockActiveUser(tx, buyer);
            require(command.items() != null && !command.items().isEmpty() && command.items().size() <= 100,
                    "INVALID_CART_BATCH");
            var old = tx.findForUpdate(Cart.class, buyer.userId()).orElse(null);
            long oldVersion = old == null ? -1L : old.version();
            if (command.expectedVersion() != null) {
                require(oldVersion == command.expectedVersion(), "VERSION_CONFLICT");
            }
            var working = new LinkedHashMap<String, Cart.Item>();
            if (old != null) {
                for (var existing : old.items()) {
                    working.put(existing.listingId(), existing);
                }
            }
            for (var mutation : command.items()) {
                Checks.notNull(mutation, "CART_ITEM");
                String listingId = Checks.text(mutation.listingId(), "LISTING", 80);
                require((mutation.quantity() != null) ^ (mutation.delta() != null), "INVALID_CART_MUTATION");
                var currentItem = working.get(listingId);
                if (mutation.quantity() != null && mutation.quantity() == 0) {
                    var listingOpt = tx.find(Listing.class, listingId);
                    if (listingOpt.isPresent() && listingOpt.get().scene().equals("CLEARANCE")) {
                        throw new BusinessException("CLEARANCE_DIRECT_BUY_ONLY");
                    }
                    working.remove(listingId);
                    continue;
                }
                int nextQty;
                if (mutation.delta() != null) {
                    Checks.qty(mutation.delta());
                    int base = currentItem == null ? 0 : currentItem.quantity();
                    nextQty = Math.addExact(base, mutation.delta());
                    Checks.qty(nextQty);
                } else {
                    require(mutation.quantity() > 0, "INVALID_QUANTITY");
                    Checks.qty(mutation.quantity());
                    nextQty = mutation.quantity();
                }
                Boolean selected = mutation.selected() != null
                        ? mutation.selected()
                        : (currentItem != null ? currentItem.selected() : Boolean.TRUE);
                if (currentItem != null
                        && nextQty == currentItem.quantity()
                        && Boolean.FALSE.equals(selected)) {
                    var listingOpt = tx.find(Listing.class, listingId);
                    if (listingOpt.isPresent() && listingOpt.get().scene().equals("CLEARANCE")) {
                        throw new BusinessException("CLEARANCE_DIRECT_BUY_ONLY");
                    }
                    long seenVer = listingOpt.map(Listing::contentVersion).orElse(currentItem.seenVersion());
                    working.put(listingId,
                            new Cart.Item(listingId, currentItem.merchantId(), nextQty, seenVer, Boolean.FALSE));
                    continue;
                }
                var listing = tx.get(Listing.class, listingId);
                if (listing.scene().equals("CLEARANCE")) {
                    caseSupport.requireSceneEnabled("CLEARANCE");
                    throw new BusinessException("CLEARANCE_DIRECT_BUY_ONLY");
                }
                caseSupport.requireSceneEnabled(listing.scene());
                var offer = tx.get(WholesaleOffer.class, listing.targetId());
                listing.purchasable();
                var merchant = tx.get(Merchant.class, offer.merchantId());
                merchant.sell(offer.category());
                caseSupport.requireSellerTypeAllowed(merchant.sellerType());
                caseSupport.requireCategory(tx, offer.category(), "WHOLESALE");
                requireActiveDropshipSupplier(tx, offer);
                validateOfferQuantity(tx, offer, nextQty);
                working.put(listing.id(),
                        new Cart.Item(listing.id(), offer.merchantId(), nextQty, listing.contentVersion(), selected));
            }
            var next = new Cart(
                    buyer.userId(),
                    old == null ? 0L : oldVersion + 1L,
                    buyer.userId(),
                    List.copyOf(working.values()));
            tx.save(next, oldVersion);
            caseSupport.emit(tx, buyer, "CartUpdated", next);
            return next;
        }, (tx, committed) -> {
            caseSupport.owner(buyer, committed);
            if (command.items() != null) {
                for (var mutation : command.items()) {
                    boolean removing = mutation.quantity() != null && mutation.quantity() == 0;
                    boolean unselecting = Boolean.FALSE.equals(mutation.selected()) && mutation.delta() == null;
                    if (!removing && !unselecting) {
                        caseSupport.requireSceneEnabled("WHOLESALE");
                        var targetListing = tx.find(Listing.class, mutation.listingId());
                        if (targetListing.isPresent()) {
                            caseSupport.requireSellerTypeAllowed(
                                    tx.get(Merchant.class, targetListing.get().merchantId()).sellerType());
                            var targetOffer = tx.find(WholesaleOffer.class, targetListing.get().targetId());
                            if (targetOffer.isPresent()) {
                                caseSupport.requireCategory(tx, targetOffer.get().category(), "WHOLESALE");
                                requireActiveDropshipSupplier(tx, targetOffer.get());
                            }
                        }
                    }
                }
            }
        });
    }

    private void validateOfferQuantity(Repository tx, WholesaleOffer offer, int quantity) {
        boolean waiveMinimum = !offer.mixedGroupId().isBlank()
                && tx.find(MixedBatchPolicy.class, offer.mixedGroupId())
                        .map(batchPolicy -> batchPolicy.enabled()
                                && batchPolicy.merchantId().equals(offer.merchantId())
                                && batchPolicy.waiveSkuMinimum()
                                && (!batchPolicy.thresholdType().equals("QUANTITY")
                                        || batchPolicy.quantityUnit().equals(offer.unit())))
                        .orElse(false);
        if (waiveMinimum && quantity >= offer.minOrderQty()
                && (quantity - offer.minOrderQty()) % offer.purchaseStep() == 0) {
            offer.unitPrice(quantity, false);
            return;
        }
        offer.unitPrice(quantity, waiveMinimum);
    }

    private static void requireActiveDropshipSupplier(ReadRepository tx, WholesaleOffer offer) {
        if (offer.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP) {
            var supplier = tx.find(Supplier.class, offer.supplierId())
                    .orElseThrow(() -> new BusinessException("SUPPLIER_DISABLED"));
            require(supplier.merchantId().equals(offer.merchantId()) && supplier.active(), "SUPPLIER_DISABLED");
        }
    }
}
