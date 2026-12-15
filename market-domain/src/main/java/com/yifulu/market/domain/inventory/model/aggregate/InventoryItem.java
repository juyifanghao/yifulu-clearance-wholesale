package com.yifulu.market.domain.inventory.model.aggregate;

import com.yifulu.market.domain.inventory.model.valobj.InventoryErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import static com.yifulu.market.types.BusinessException.require;

/** onHand 是未售出的实物销售单位（包括预占），付款后 onHand 减少，sold 增加。 */
@AggregateCode("InventoryItem")
public record InventoryItem(
        String id,
        long version,
        String merchantId,
        int onHand,
        int reserved,
        int sold,
        boolean replenishable,
        int refundRestockQuota) implements Aggregate {

    public InventoryItem {
        require(onHand >= 0 && reserved >= 0 && reserved <= onHand && sold >= 0
                && refundRestockQuota >= 0 && refundRestockQuota <= sold,
                InventoryErrorCode.INVENTORY_INVARIANT);
    }

    public InventoryItem(
            String id, long version, String merchantId, int onHand, int reserved, int sold, boolean replenishable) {
        this(id, version, merchantId, onHand, reserved, sold, replenishable, 0);
    }

    public int available() {
        return onHand - reserved;
    }

    public InventoryItem reserve(int qty) {
        Checks.qty(qty);
        require(available() >= qty, InventoryErrorCode.OUT_OF_STOCK);
        return new InventoryItem(id, version + 1, merchantId, onHand, Math.addExact(reserved, qty), sold,
                replenishable, refundRestockQuota);
    }

    public InventoryItem release(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, InventoryErrorCode.RESERVATION_MISMATCH);
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved - qty, sold, replenishable,
                refundRestockQuota);
    }

    public InventoryItem confirm(int qty) {
        Checks.qty(qty);
        require(reserved >= qty, InventoryErrorCode.RESERVATION_MISMATCH);
        return new InventoryItem(id, version + 1, merchantId, onHand - qty, reserved - qty, Math.addExact(sold, qty),
                replenishable, refundRestockQuota);
    }

    public InventoryItem recordRefundAllowance(int qty) {
        Checks.qty(qty);
        int nextQuota = Math.addExact(refundRestockQuota, qty);
        require(nextQuota <= sold, InventoryErrorCode.SOLD_QUANTITY_MISMATCH);
        return new InventoryItem(id, version + 1, merchantId, onHand, reserved, sold, replenishable, nextQuota);
    }

    public InventoryItem adjust(int delta) {
        require(delta != 0, InventoryErrorCode.ZERO_ADJUSTMENT);
        long updatedLong = (long) onHand + (long) delta;
        if (!replenishable) {
            if (delta > 0) {
                require(delta <= refundRestockQuota, InventoryErrorCode.CLEARANCE_CANNOT_REPLENISH);
                require(updatedLong <= 1_000_000L, InventoryErrorCode.STOCK_LIMIT);
                int updated = (int) updatedLong;
                return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold - delta, false,
                        refundRestockQuota - delta);
            }
            require(updatedLong >= (long) reserved, InventoryErrorCode.CANNOT_REMOVE_RESERVED_STOCK);
            int updated = (int) updatedLong;
            return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold, false, refundRestockQuota);
        }
        require(updatedLong >= (long) reserved, InventoryErrorCode.CANNOT_REMOVE_RESERVED_STOCK);
        require(updatedLong <= 1_000_000L, InventoryErrorCode.STOCK_LIMIT);
        int updated = (int) updatedLong;
        int consumedQuota = delta > 0 ? Math.min(delta, refundRestockQuota) : 0;
        return new InventoryItem(id, version + 1, merchantId, updated, reserved, sold - consumedQuota, true,
                refundRestockQuota - consumedQuota);
    }
}
