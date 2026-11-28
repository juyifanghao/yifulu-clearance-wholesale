package com.yifulu.market.domain.wholesale.model.aggregate;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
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
    public boolean waivesSkuMinimumFor(int selectedOfferCount) {
        return waiveSkuMinimum && selectedOfferCount >= 2;
    }

    public void validate(List<WholesaleOffer> offers, Map<String, Integer> quantityByOfferId) {
        require(enabled, "MIXED_POLICY_DISABLED");
        require(!offers.isEmpty(), "EMPTY_MIXED_GROUP");
        boolean skuMinimumWaived = waivesSkuMinimumFor(offers.size());
        long groupThresholdTotal = 0;
        for (var offer : offers) {
            require(merchantId.equals(offer.merchantId()) && id.equals(offer.mixedGroupId()), "MIXED_GROUP_MISMATCH");
            int quantity = quantityByOfferId.get(offer.id());
            long unitPriceCents = offer.unitPrice(quantity, skuMinimumWaived);
            if (thresholdType.equals("QUANTITY")) {
                require(quantityUnit.equals(offer.unit()), "MIXED_UNIT_MISMATCH");
                groupThresholdTotal = Math.addExact(groupThresholdTotal, quantity);
            } else
                groupThresholdTotal = Math.addExact(groupThresholdTotal, Math.multiplyExact(unitPriceCents, quantity));
        }
        require(groupThresholdTotal >= minimum, "MIXED_THRESHOLD_NOT_MET");
    }
}
