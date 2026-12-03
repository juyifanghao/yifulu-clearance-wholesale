package com.yifulu.market.domain.catalog.model.valobj;

import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;

/** 清仓商品资产成色分级枚举。 */
public enum DisclosureCondition implements CodedEnum {
    NEW_OVERSTOCK, DISPLAY_SAMPLE, USED_EQUIPMENT, MIXED_ASSETS, OTHER;

    @Override
    public ErrorCode invalidError() {
        return CatalogErrorCode.INVALID_CONDITION;
    }

    public static DisclosureCondition parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(CatalogErrorCode.INVALID_CONDITION);
        }
        String normalized = raw.strip();
        for (DisclosureCondition value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(CatalogErrorCode.INVALID_CONDITION);
    }
}
