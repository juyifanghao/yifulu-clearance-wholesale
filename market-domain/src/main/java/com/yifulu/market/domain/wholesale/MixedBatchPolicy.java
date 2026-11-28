package com.yifulu.market.domain.wholesale;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.types.*;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;
/** 同商家显式混批；数量门槛禁止混合“件/箱/台”等单位；金额门槛不含运费。 */
@AggregateCode("MixedBatchPolicy")
public record MixedBatchPolicy(String id, long version, String merchantId, String thresholdType, long minimum,
        boolean waiveSkuMinimum, String quantityUnit, boolean enabled) implements Aggregate {
    public MixedBatchPolicy {
        require(Set.of("QUANTITY", "AMOUNT").contains(thresholdType), "INVALID_MIXED_THRESHOLD");
        require(minimum > 0, "INVALID_MIXED_MINIMUM");
        Checks.amount(minimum);
        if (thresholdType.equals("QUANTITY"))
            Checks.text(quantityUnit, "MIXED_UNIT", 30);
    }
    public void validate(List<WholesaleOffer> offers, Map<String, Integer> quantities) {
        require(enabled, "MIXED_POLICY_DISABLED");
        require(!offers.isEmpty(), "EMPTY_MIXED_GROUP");
        boolean effectiveWaive = waiveSkuMinimum && offers.size() >= 2;
        long total = 0;
        for (var offer : offers) {
            require(merchantId.equals(offer.merchantId()) && id.equals(offer.mixedGroupId()), "MIXED_GROUP_MISMATCH");
            int qty = quantities.get(offer.id());
            long unitPrice = offer.unitPrice(qty, effectiveWaive);
            if (thresholdType.equals("QUANTITY")) {
                require(quantityUnit.equals(offer.unit()), "MIXED_UNIT_MISMATCH");
                total = Math.addExact(total, qty);
            } else
                total = Math.addExact(total, Math.multiplyExact(unitPrice, qty));
        }
        require(total >= minimum, "MIXED_THRESHOLD_NOT_MET");
    }
}
