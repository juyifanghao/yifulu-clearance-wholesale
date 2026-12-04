package com.yifulu.market.domain.inventory.model.valobj;

import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;
import java.util.Optional;

/** 历史清仓盘点明细中单件售后实物的处置归类。 */
public enum LegacyUnitDisposition implements CodedEnum {
    REFUND_CREDIT, PREVIOUSLY_BOOKED, NEW_RETURN;

    @Override
    public ErrorCode invalidError() {
        return InventoryErrorCode.INVALID_RESTOCK_EVIDENCE;
    }

    public static Optional<LegacyUnitDisposition> tryParse(String raw) {
        if (raw == null) {
            return Optional.empty();
        }
        for (LegacyUnitDisposition value : values()) {
            if (value.name().equals(raw)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }
}
