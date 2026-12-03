package com.yifulu.market.domain.shared.model.valobj;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.Set;

/** 平台双交易板块：企业尾货清仓 vs 线上日常批发。 */
public enum MarketScene implements CodedEnum {
    CLEARANCE, WHOLESALE;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_SCENE;
    }

    public static MarketScene parse(String raw) {
        return parse(raw, "INVALID_SCENE");
    }

    public static MarketScene parse(String raw, String errorCode) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(errorCode);
        }
        String normalized = raw.strip();
        for (MarketScene value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(errorCode);
    }

    public static Set<MarketScene> parseSet(Collection<String> rawValues, String errorCode) {
        if (rawValues == null) {
            throw new BusinessException(errorCode);
        }
        var out = new LinkedHashSet<MarketScene>();
        for (String item : rawValues) {
            out.add(parse(item, errorCode));
        }
        return Set.copyOf(out);
    }
}
