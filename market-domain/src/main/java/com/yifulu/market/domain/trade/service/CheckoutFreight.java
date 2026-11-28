package com.yifulu.market.domain.trade.service;

import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import java.util.Map;
import java.util.TreeMap;

/** 同一商品的多个规格合并收取最高固定运费，不同商品累加。 */
public final class CheckoutFreight {
    private final Map<String, Long> feeCentsByProductId = new TreeMap<>();

    public void include(String productId, long deliveryFeeCents) {
        feeCentsByProductId.merge(productId, deliveryFeeCents, Math::max);
    }

    public long totalCents(DeliveryMethod method) {
        return method == DeliveryMethod.PICKUP
                ? 0
                : feeCentsByProductId.values().stream()
                        .mapToLong(Long::longValue).reduce(0, Math::addExact);
    }
}
