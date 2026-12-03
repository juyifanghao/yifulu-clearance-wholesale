package com.yifulu.market.domain.inventory.model.valobj;

import com.yifulu.market.types.ErrorCategory;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.ErrorCodeRegistry;

/** 库存台账、预占释放与历史清仓盘点核验领域错误码。 */
public enum InventoryErrorCode implements ErrorCode {
    CANNOT_REMOVE_RESERVED_STOCK, CLEARANCE_CANNOT_REPLENISH, EMPTY_RESERVATION, INVALID_LEGACY_RESTOCK_SOURCE, INVALID_RESTOCK_EVIDENCE, INVALID_STOCK_COUNT, INVENTORY_INVARIANT, LEGACY_FULFILLMENT_REVIEW_REQUIRED, LEGACY_STOCKTAKE_LIMIT, LEGACY_STOCK_REVIEW_REQUIRED, NOT_LEGACY_RESTOCK_SOURCE, NO_FROZEN_CLEARANCE_ALLOWANCE, NO_LEGACY_STOCK_REVIEW, NO_PENDING_LEGACY_FULFILLMENT, OUT_OF_STOCK(
            ErrorCategory.CONFLICT,
            true), RESERVATION_MISMATCH, RESERVATION_NOT_ACTIVE, SOLD_QUANTITY_MISMATCH, STOCK_LIMIT, TAKE_ALL_CANNOT_REDUCE_STOCK, ZERO_ADJUSTMENT;

    static {
        ErrorCodeRegistry.register(values());
    }

    private final ErrorCategory category;
    private final boolean definiteRejection;

    InventoryErrorCode() {
        this(ErrorCategory.UNPROCESSABLE, true);
    }

    InventoryErrorCode(ErrorCategory category) {
        this(category, category == ErrorCategory.UNPROCESSABLE);
    }

    InventoryErrorCode(ErrorCategory category, boolean definiteRejection) {
        this.category = category;
        this.definiteRejection = definiteRejection;
    }

    @Override
    public String code() {
        return name();
    }

    @Override
    public ErrorCategory category() {
        return category;
    }

    @Override
    public boolean definiteRejection() {
        return definiteRejection;
    }
}
