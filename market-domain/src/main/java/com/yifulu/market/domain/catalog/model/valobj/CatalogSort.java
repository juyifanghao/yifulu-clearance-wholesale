package com.yifulu.market.domain.catalog.model.valobj;

import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import java.util.Locale;

/** 公开商品目录检索排序策略。 */
public enum CatalogSort implements CodedEnum {
    DEFAULT, PRICE_ASC, PRICE_DESC;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_ARGUMENT;
    }

    public boolean isPriceSorted() {
        return this == PRICE_ASC || this == PRICE_DESC;
    }

    public boolean isAscendingPrice() {
        return this == PRICE_ASC;
    }

    public static CatalogSort parseOrDefault(String raw) {
        if (raw == null || raw.isBlank()) {
            return DEFAULT;
        }
        String normalized = raw.strip().toUpperCase(Locale.ROOT);
        for (CatalogSort candidate : values()) {
            if (candidate.name().equals(normalized)) {
                return candidate;
            }
        }
        throw new BusinessException(CommonErrorCode.INVALID_ARGUMENT);
    }
}
