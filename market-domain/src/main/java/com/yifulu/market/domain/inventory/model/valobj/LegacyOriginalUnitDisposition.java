package com.yifulu.market.domain.inventory.model.valobj;

import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.ErrorCode;
import java.util.Optional;

/** 历史清仓盘点找回原件的来源判定归类。 */
public enum LegacyOriginalUnitDisposition implements CodedEnum {
    ORIGINAL_UNSOLD, SOURCE_UNRESOLVED;

    @Override
    public ErrorCode invalidError() {
        return InventoryErrorCode.INVALID_RESTOCK_EVIDENCE;
    }

    public static Optional<LegacyOriginalUnitDisposition> tryParse(String raw) {
        if (raw == null) {
            return Optional.empty();
        }
        for (LegacyOriginalUnitDisposition value : values()) {
            if (value.name().equals(raw)) {
                return Optional.of(value);
            }
        }
        return Optional.empty();
    }
}
