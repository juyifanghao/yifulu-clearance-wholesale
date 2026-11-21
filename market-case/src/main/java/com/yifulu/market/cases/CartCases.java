package com.yifulu.market.cases;

import com.yifulu.market.domain.cart.Cart;
import com.yifulu.market.domain.catalog.*;
import com.yifulu.market.domain.merchant.Merchant;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.wholesale.WholesaleOffer;
import com.yifulu.market.types.BusinessException;
import java.util.List;
import static com.yifulu.market.types.BusinessException.require;

/** 批发进货车；清仓只允许直接购买。 */
public final class CartCases {
    private final CaseSupport s;

    public CartCases(CaseSupport support) {
        this.s = support;
    }

    public Cart cart(Actor actor, String key, Commands.CartChange command) {
        return s.write(actor, "ChangeCart", key, command, Cart.class, tx -> {}, tx -> {
            var old = tx.find(Cart.class, actor.userId()).orElse(null);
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
                                        selected
                                ))
                );
            } else {
                next = old.change(
                        listing.id(),
                        offer.merchantId(),
                        command.quantity(),
                        listing.contentVersion(),
                        command.selected()
                );
            }
            tx.save(next, version);
            s.emit(tx, actor, "CartUpdated", next);
            return next;
        });
    }
}

