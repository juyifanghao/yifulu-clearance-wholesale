package com.yifulu.market.cases;

import com.yifulu.market.domain.cart.Cart;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.merchant.Merchant;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.util.LinkedHashMap;
import java.util.List;
import static com.yifulu.market.types.BusinessException.require;

/** 批发进货车；清仓只允许直接购买。 */
public final class CartCases {
    private final CaseSupport s;

    public CartCases(CaseSupport support) {
        this.s = support;
    }

    public Cart cart(Actor actor, String key, Commands.CartChange command) {
        return s.write(actor, "ChangeCart", key, command, Cart.class, tx -> {
        }, tx -> {
            var old = tx.findForUpdate(Cart.class, actor.userId()).orElse(null);
            long version = old == null ? -1 : old.version();
            require(version == command.expectedVersion(), "VERSION_CONFLICT");
            var listing = tx.get(Listing.class, command.listingId());
            if (listing.scene().equals("CLEARANCE")) {
                throw new BusinessException("CLEARANCE_DIRECT_BUY_ONLY");
            }
            var offer = tx.get(WholesaleOffer.class, listing.targetId());
            if (command.quantity() > 0) {
                listing.purchasable();
                tx.get(Merchant.class, offer.merchantId()).sell(offer.category());
            }
            Boolean selected = command.selected() == null ? Boolean.TRUE : command.selected();
            Cart next;
            if (old == null) {
                next = new Cart(
                        actor.userId(),
                        0,
                        actor.userId(),
                        command.quantity() == 0
                                ? List.of()
                                : List.of(new Cart.Item(
                                        listing.id(),
                                        offer.merchantId(),
                                        command.quantity(),
                                        listing.contentVersion(),
                                        selected)));
            } else {
                next = old.change(
                        listing.id(),
                        offer.merchantId(),
                        command.quantity(),
                        listing.contentVersion(),
                        command.selected());
            }
            tx.save(next, version);
            s.emit(tx, actor, "CartUpdated", next);
            return next;
        });
    }

    public Cart batchCart(Actor actor, String key, Commands.CartBatchChange command) {
        return s.write(actor, "BatchChangeCart", key, command, Cart.class, tx -> {
        }, tx -> {
            require(command.items() != null && !command.items().isEmpty() && command.items().size() <= 100,
                    "INVALID_CART_BATCH");
            var old = tx.findForUpdate(Cart.class, actor.userId()).orElse(null);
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
                var listing = tx.get(Listing.class, listingId);
                if (listing.scene().equals("CLEARANCE")) {
                    throw new BusinessException("CLEARANCE_DIRECT_BUY_ONLY");
                }
                var offer = tx.get(WholesaleOffer.class, listing.targetId());
                listing.purchasable();
                tx.get(Merchant.class, offer.merchantId()).sell(offer.category());
                Boolean selected = mutation.selected() != null
                        ? mutation.selected()
                        : (currentItem != null ? currentItem.selected() : Boolean.TRUE);
                working.put(listing.id(),
                        new Cart.Item(listing.id(), offer.merchantId(), nextQty, listing.contentVersion(), selected));
            }
            var next = new Cart(
                    actor.userId(),
                    old == null ? 0L : oldVersion + 1L,
                    actor.userId(),
                    List.copyOf(working.values()));
            tx.save(next, oldVersion);
            s.emit(tx, actor, "CartUpdated", next);
            return next;
        });
    }
}
