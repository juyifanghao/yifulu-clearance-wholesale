package com.yifulu.market.domain.cart.model.aggregate;
import com.yifulu.market.domain.cart.model.valobj.CartErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import static com.yifulu.market.types.BusinessException.require;
/** 进货车仅保存批发采购意图与勾选态。跨商家可存放，结算必须选择一个商家；清仓直购不进车。 */
@AggregateCode("Cart")
public record Cart(String id, long version, String ownerId, List<Item> items) implements Aggregate {
    public record Item(String listingId, String merchantId, int quantity, long seenVersion, Boolean selected) {
        public Item {
            Checks.qty(quantity);
            selected = selected == null ? Boolean.TRUE : selected;
        }
        public Item(String listingId, String merchantId, int quantity, long seenVersion) {
            this(listingId, merchantId, quantity, seenVersion, Boolean.TRUE);
        }
    }
    public Cart {
        items = List.copyOf(items);
        require(items.size() <= 100, CartErrorCode.CART_LIMIT);
        require(items.stream().map(Item::listingId).distinct().count() == items.size(),
                CartErrorCode.DUPLICATE_CART_ITEM);
    }
    public Cart change(String offer, String merchant, int quantity, long seenVersion) {
        return change(offer, merchant, quantity, seenVersion, null);
    }
    public Cart change(String offer, String merchant, int quantity, long seenVersion, Boolean selected) {
        Boolean keepSelected = selected;
        if (keepSelected == null) {
            for (var existing : items)
                if (existing.listingId().equals(offer)) {
                    keepSelected = existing.selected();
                    break;
                }
            if (keepSelected == null)
                keepSelected = Boolean.TRUE;
        }
        var updated = new ArrayList<Item>(items.size() + 1);
        boolean replaced = false;
        for (var existing : items) {
            if (existing.listingId().equals(offer)) {
                replaced = true;
                if (quantity > 0)
                    updated.add(new Item(offer, merchant, quantity, seenVersion, keepSelected));
                else
                    require(quantity == 0, CommonErrorCode.INVALID_QUANTITY);
            } else
                updated.add(existing);
        }
        if (!replaced) {
            if (quantity > 0)
                updated.add(new Item(offer, merchant, quantity, seenVersion, keepSelected));
            else
                require(quantity == 0, CommonErrorCode.INVALID_QUANTITY);
        }
        return new Cart(id, version + 1, ownerId, updated);
    }
    public void requireCoversSelectedCheckout(Map<String, Integer> orderedByListingId) {
        requireCoversSelectedCheckout(null, orderedByListingId);
    }
    public void requireCoversSelectedCheckout(String merchantId, Map<String, Integer> orderedByListingId) {
        require(orderedByListingId != null && !orderedByListingId.isEmpty(), CartErrorCode.CART_CHANGED_REPREVIEW);
        var byListing = new HashMap<String, Item>(items.size());
        for (var existing : items) {
            byListing.put(existing.listingId(), existing);
        }
        for (var entry : orderedByListingId.entrySet()) {
            Integer ordered = entry.getValue();
            require(ordered != null && ordered > 0, CartErrorCode.CART_CHANGED_REPREVIEW);
            var existing = byListing.get(entry.getKey());
            require(existing != null
                    && (merchantId == null || existing.merchantId().equals(merchantId))
                    && Boolean.TRUE.equals(existing.selected())
                    && existing.quantity() >= ordered,
                    CartErrorCode.CART_CHANGED_REPREVIEW);
        }
    }
    public Cart deductOrdered(String merchantId, Map<String, Integer> orderedByListingId) {
        requireCoversSelectedCheckout(merchantId, orderedByListingId);
        var updated = new ArrayList<Item>(items.size());
        for (var existing : items) {
            Integer ordered = orderedByListingId.get(existing.listingId());
            if (ordered == null) {
                updated.add(existing);
            } else if (existing.quantity() > ordered) {
                updated.add(new Item(existing.listingId(), existing.merchantId(), existing.quantity() - ordered,
                        existing.seenVersion(), existing.selected()));
            }
        }
        return new Cart(id, version + 1, ownerId, updated);
    }
}
