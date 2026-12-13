package com.yifulu.market.domain.trade.model.valobj;

import com.yifulu.market.types.Checks;
import java.util.Collections;
import java.util.Map;
import java.util.TreeMap;
import static com.yifulu.market.types.BusinessException.require;

/** 店铺级与单商品级六模式运费策略配置（挂载于 Storefront 聚合，默认空配置 100% 向后兼容）。 */
public record StorefrontFreightConfig(
        FreightPolicy defaultPolicy,
        Map<String, FreightPolicy> listingPolicies) {
    private static final int MAX_LISTING_OVERRIDES = 500;
    private static final StorefrontFreightConfig EMPTY = new StorefrontFreightConfig(null, Map.of());

    public StorefrontFreightConfig {
        if (listingPolicies == null || listingPolicies.isEmpty()) {
            listingPolicies = Map.of();
        } else {
            var sorted = new TreeMap<String, FreightPolicy>();
            for (var entry : listingPolicies.entrySet()) {
                String normalizedId = Checks.text(entry.getKey(), "LISTING_ID", 80);
                require(entry.getValue() != null, TradeErrorCode.INVALID_FREIGHT_POLICY);
                sorted.put(normalizedId, entry.getValue());
            }
            require(sorted.size() <= MAX_LISTING_OVERRIDES, TradeErrorCode.INVALID_FREIGHT_POLICY);
            listingPolicies = Collections.unmodifiableMap(sorted);
        }
    }

    public static StorefrontFreightConfig empty() {
        return EMPTY;
    }

    public boolean isEmpty() {
        return defaultPolicy == null && listingPolicies.isEmpty();
    }

    public FreightPolicy resolveForListing(String listingId, long fallbackFixedFeeCents) {
        if (listingId != null && !listingId.isBlank()) {
            FreightPolicy override = listingPolicies.get(listingId.strip());
            if (override != null) {
                return resolveFixedFallback(override, fallbackFixedFeeCents);
            }
        }
        if (defaultPolicy != null) {
            return resolveFixedFallback(defaultPolicy, fallbackFixedFeeCents);
        }
        return FreightPolicy.fixed(fallbackFixedFeeCents);
    }

    private static FreightPolicy resolveFixedFallback(FreightPolicy policy, long fallbackFixedFeeCents) {
        if (policy.mode() == FreightMode.FIXED && policy.fixedFeeCents() == null) {
            return FreightPolicy.fixed(fallbackFixedFeeCents);
        }
        return policy;
    }
}
