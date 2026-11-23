package com.yifulu.market.domain.inventory;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import static com.yifulu.market.types.BusinessException.require;
/** onHand 是未售出的实物销售单位（包括预占），付款后 onHand 减少，sold 增加。 */
public record InventoryItem(String id, long version, String merchantId, int onHand, int reserved, int sold,
        boolean replenishable) implements Aggregate {
    public InventoryItem {
        require(onHand >= 0 && reserved >= 0 && reserved <= onHand && sold >= 0, "INVENTORY_INVARIANT");
    }
    public int available() {
        return onHand - reserved;
    }
    public InventoryItem reserve(int qty) {
        Checks.qty(qty);
        require(available() >= qty, "OUT_OF_STOCK");
        return new InventoryItem(id, version + 1, merchantId, onHand, Math.addExact(reserved, qty), sold,
                replenishable);
    }
    public InventoryItem release(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, "RESERVATION_MISMATCH");
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved - qty, sold, replenishable);
    }
    public InventoryItem confirm(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, "RESERVATION_MISMATCH");
        return new InventoryItem(id, version + 1, merchantId, onHand - qty, reserved - qty, Math.addExact(sold, qty),
                replenishable);
    }
    public InventoryItem adjust(int delta) {
        require(delta != 0, "ZERO_ADJUSTMENT");
        require(delta < 0 || replenishable, "CLEARANCE_CANNOT_REPLENISH");
        int updated = Math.addExact(onHand, delta);
        require(updated >= reserved, "CANNOT_REMOVE_RESERVED_STOCK");
        require(updated <= 1_000_000, "STOCK_LIMIT");
        return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold, replenishable);
    }
}
