package com.yifulu.market.domain.inventory.model.aggregate;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import static com.yifulu.market.types.BusinessException.require;
/** onHand 是未售出的实物销售单位（包括预占），付款后 onHand 减少，sold 增加。 */
@AggregateCode("InventoryItem")
public record InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
        boolean replenishable, int refundRestockQuota, int frozenLegacyRestockQuota) implements Aggregate {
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
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved, sold, false,
                refundRestockQuota + 1, frozenLegacyRestockQuota - 1);
    }
    public int available() {
        return onHand - reserved;
    }
    public InventoryItem reserve(int qty) {
        Checks.qty(qty);
        require(available() >= qty, "OUT_OF_STOCK");
        return new InventoryItem(id, version + 1, merchantId, onHand, Math.addExact(reserved, qty), sold,
                replenishable, refundRestockQuota, frozenLegacyRestockQuota);
    }
    public InventoryItem release(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, "RESERVATION_MISMATCH");
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved - qty, sold, replenishable,
                refundRestockQuota, frozenLegacyRestockQuota);
    }
    public InventoryItem confirm(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, "RESERVATION_MISMATCH");
        return new InventoryItem(id, version + 1, merchantId, onHand - qty, reserved - qty, Math.addExact(sold, qty),
                replenishable, refundRestockQuota, frozenLegacyRestockQuota);
    }
    public InventoryItem recordRefundAllowance(int qty) {
        Checks.qty(qty);
        int nextQuota = Math.addExact(refundRestockQuota, qty);
        require((long) nextQuota + frozenLegacyRestockQuota <= sold, "SOLD_QUANTITY_MISMATCH");
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved, sold, replenishable, nextQuota,
                frozenLegacyRestockQuota);
    }
    public InventoryItem adjust(int delta) {
        require(delta != 0, "ZERO_ADJUSTMENT");
        if (!replenishable) {
            if (delta > 0) {
                require(delta <= refundRestockQuota, "CLEARANCE_CANNOT_REPLENISH");
                int updated = Math.addExact(onHand, delta);
                require(updated <= 1_000_000, "STOCK_LIMIT");
                return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold - delta, false,
                        refundRestockQuota - delta, frozenLegacyRestockQuota);
            }
            int updated = Math.addExact(onHand, delta);
            require(updated >= reserved, "CANNOT_REMOVE_RESERVED_STOCK");
            return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold, false, refundRestockQuota,
                    frozenLegacyRestockQuota);
        }
        int updated = Math.addExact(onHand, delta);
        require(updated >= reserved, "CANNOT_REMOVE_RESERVED_STOCK");
        require(updated <= 1_000_000, "STOCK_LIMIT");
        int consumedQuota = delta > 0 ? Math.min(delta, refundRestockQuota) : 0;
        return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold - consumedQuota, true,
                refundRestockQuota - consumedQuota);
    }
}
