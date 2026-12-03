package com.yifulu.market.domain.shared.model.valobj;

import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.types.ErrorCode;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CodedEnum;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.Set;

/** 订单与商品支持的物流交付方式：快递发货 vs 到店自提。 */
public enum DeliveryMethod implements CodedEnum {
    SHIP, PICKUP;

    @Override
    public ErrorCode invalidError() {
        return CommonErrorCode.INVALID_DELIVERY;
    }

    public static DeliveryMethod parse(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BusinessException(CommonErrorCode.INVALID_DELIVERY);
        }
        String normalized = raw.strip();
        for (DeliveryMethod value : values()) {
            if (value.name().equals(normalized)) {
                return value;
            }
        }
        throw new BusinessException(CommonErrorCode.INVALID_DELIVERY);
    }

    public static Set<DeliveryMethod> parseSet(Collection<String> rawValues) {
        if (rawValues == null) {
            throw new BusinessException(CommonErrorCode.INVALID_DELIVERY);
        }
        var out = new LinkedHashSet<DeliveryMethod>();
        for (String item : rawValues) {
            out.add(parse(item));
        }
        return Set.copyOf(out);
    }
}
