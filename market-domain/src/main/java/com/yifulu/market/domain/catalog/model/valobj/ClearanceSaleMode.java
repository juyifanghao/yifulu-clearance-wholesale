package com.yifulu.market.domain.catalog.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 清仓批次销售模式：按单件拆零销售 vs 整批不可拆一口价买断。 */
public enum ClearanceSaleMode implements CodedEnum {
    PIECE, TAKE_ALL;

    @Override
    public String invalidCode() {
        return "INVALID_SALE_MODE";
    }

    public static ClearanceSaleMode parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException("INVALID_SALE_MODE");
        }
        String normalized = raw.strip();
        for (ClearanceSaleMode value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException("INVALID_SALE_MODE");
    }

    public boolean isPiece() {
        return this == PIECE;
    }

    public boolean isTakeAll() {
        return this == TAKE_ALL;
    }
}
