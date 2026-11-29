package com.yifulu.market.domain.inventory.model.aggregate;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import static com.yifulu.market.types.BusinessException.require;
/** onHand 是未售出的实物销售单位（包括预占），付款后 onHand 减少，sold 增加。 */
@AggregateCode("InventoryItem")
public record InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
        boolean replenishable, int refundRestockQuota, int frozenLegacyRestockQuota,
        boolean legacySnapshot, LegacyStocktake legacyStocktake) implements Aggregate {
    public record LegacyStocktake(boolean shortage, int releaseLimit, int orderUnitsRemaining,
            java.util.Set<String> pendingOrders) {
        public LegacyStocktake {
            require(releaseLimit >= 0 && orderUnitsRemaining >= 0, "INVENTORY_INVARIANT");
            pendingOrders = java.util.Set.copyOf(pendingOrders);
        }
    }

    public InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
            boolean replenishable, int refundRestockQuota, int frozenLegacyRestockQuota) {
        this(id, version, merchantId, onHand, reserved, sold, replenishable, refundRestockQuota,
                frozenLegacyRestockQuota, frozenLegacyRestockQuota > 0, null);
    }

    public InventoryItem recordStocktake(int correctedOnHand, LegacyStocktake count) {
        return new InventoryItem(id, version + 1, merchantId, correctedOnHand, reserved, sold, replenishable,
                refundRestockQuota, frozenLegacyRestockQuota, legacySnapshot, count);
    }
    public InventoryItem {
        require(onHand >= 0 && reserved >= 0 && reserved <= onHand && sold >= 0
                && frozenLegacyRestockQuota >= 0 && (!replenishable || frozenLegacyRestockQuota == 0)
                && refundRestockQuota >= 0 && (long) refundRestockQuota + frozenLegacyRestockQuota <= sold,
                "INVENTORY_INVARIANT");
    }
    public InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
            boolean replenishable) {
        this(id, version, merchantId, onHand, reserved, sold, replenishable, 0);
    }
    public InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
            boolean replenishable, int refundRestockQuota) {
        this(id, version, merchantId, onHand, reserved, sold, replenishable, refundRestockQuota, 0);
    }
    public InventoryItem verifyLegacyRestockUnit() {
        require(!replenishable && frozenLegacyRestockQuota > 0, "NO_FROZEN_CLEARANCE_ALLOWANCE");
        var count = legacyStocktake;
        if (count != null) {
            require(!count.shortage() && count.releaseLimit() > 0, "LEGACY_STOCKTAKE_LIMIT");
            count = new LegacyStocktake(false, count.releaseLimit() - 1, count.orderUnitsRemaining(),
                    count.pendingOrders());
        }
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved, sold, false,
                refundRestockQuota + 1, frozenLegacyRestockQuota - 1, legacySnapshot, count);
    }
    public int available() {
        return onHand - reserved;
    }
    public InventoryItem reserve(int qty) {
        Checks.qty(qty);
        require(available() >= qty, "OUT_OF_STOCK");
        return new InventoryItem(id, version + 1, merchantId, onHand, Math.addExact(reserved, qty), sold,
                replenishable, refundRestockQuota, frozenLegacyRestockQuota, legacySnapshot, legacyStocktake);
    }
    public InventoryItem release(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, "RESERVATION_MISMATCH");
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved - qty, sold, replenishable,
                refundRestockQuota, frozenLegacyRestockQuota, legacySnapshot, legacyStocktake);
    }
    public InventoryItem confirm(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, "RESERVATION_MISMATCH");
        return new InventoryItem(id, version + 1, merchantId, onHand - qty, reserved - qty, Math.addExact(sold, qty),
                replenishable, refundRestockQuota, frozenLegacyRestockQuota, legacySnapshot, legacyStocktake);
    }
    public InventoryItem recordRefundAllowance(int qty) {
        Checks.qty(qty);
        int nextQuota = Math.addExact(refundRestockQuota, qty);
        require((long) nextQuota + frozenLegacyRestockQuota <= sold, "SOLD_QUANTITY_MISMATCH");
        var count = legacyStocktake;
        if (count != null && count.releaseLimit() > 0)
            count = new LegacyStocktake(count.shortage(), Math.max(0, count.releaseLimit() - qty),
                    count.orderUnitsRemaining(), count.pendingOrders());
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved, sold, replenishable, nextQuota,
                frozenLegacyRestockQuota, legacySnapshot, count);
    }
    public InventoryItem adjust(int delta) {
        require(delta != 0, "ZERO_ADJUSTMENT");
        if (!replenishable) {
            if (delta > 0) {
                require(delta <= refundRestockQuota, "CLEARANCE_CANNOT_REPLENISH");
                int updated = Math.addExact(onHand, delta);
                require(updated <= 1_000_000, "STOCK_LIMIT");
                return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold - delta, false,
                        refundRestockQuota - delta, frozenLegacyRestockQuota, legacySnapshot, legacyStocktake);
            }
            int updated = Math.addExact(onHand, delta);
            require(updated >= reserved, "CANNOT_REMOVE_RESERVED_STOCK");
            return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold, false, refundRestockQuota,
                    frozenLegacyRestockQuota, legacySnapshot, legacyStocktake);
        }
        int updated = Math.addExact(onHand, delta);
        require(updated >= reserved, "CANNOT_REMOVE_RESERVED_STOCK");
        require(updated <= 1_000_000, "STOCK_LIMIT");
        int consumedQuota = delta > 0 ? Math.min(delta, refundRestockQuota) : 0;
        return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold - consumedQuota, true,
                refundRestockQuota - consumedQuota);
    }
}
