package com.yifulu.market.domain.inventory.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 订单库存预占清单状态：预占中、已支付确认扣减、已释放归还。 */
public enum StockReservationState implements CodedEnum {
    RESERVED, CONFIRMED, RELEASED;

    @Override
    public ErrorCode invalidError() {
        return InventoryErrorCode.INVENTORY_INVARIANT;
    }

    public static StockReservationState parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(InventoryErrorCode.INVENTORY_INVARIANT);
        }
        String normalized = raw.strip();
        for (StockReservationState value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(InventoryErrorCode.INVENTORY_INVARIANT);
    }

    public boolean isReserved() {
        return this == RESERVED;
    }

    public boolean isConfirmed() {
        return this == CONFIRMED;
    }

    public boolean isReleased() {
        return this == RELEASED;
    }

    public boolean isTerminal() {
        return this == CONFIRMED || this == RELEASED;
    }
}
