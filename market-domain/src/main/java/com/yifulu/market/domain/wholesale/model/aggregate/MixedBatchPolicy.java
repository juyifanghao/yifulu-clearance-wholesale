package com.yifulu.market.domain.wholesale.model.aggregate;
import com.yifulu.market.domain.wholesale.model.valobj.MixedThresholdType;
import com.yifulu.market.domain.wholesale.model.valobj.WholesaleErrorCode;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import com.yifulu.market.types.Checks;
import java.util.List;
import java.util.Map;
import static com.yifulu.market.types.BusinessException.require;
/** 同商家显式混批；数量门槛禁止混合“件/箱/台”等单位；金额门槛不含运费。 */
@AggregateCode("MixedBatchPolicy")
public record MixedBatchPolicy(String id, long version, String merchantId, String thresholdType, long minimum,
        boolean waiveSkuMinimum, String quantityUnit, boolean enabled) implements Aggregate {
    public MixedBatchPolicy {
        MixedThresholdType parsedType = MixedThresholdType.parse(thresholdType);
        thresholdType = parsedType.name();
        if (parsedType.isQuantity()) {
            require(minimum >= 2, WholesaleErrorCode.INVALID_MIXED_MINIMUM);
            Checks.amount(minimum);
            Checks.text(quantityUnit, "MIXED_UNIT", 30);
        } else {
            require(minimum > 0, WholesaleErrorCode.INVALID_MIXED_MINIMUM);
            Checks.amount(minimum);
        }
    }

    public MixedThresholdType thresholdTypeEnum() {
        return MixedThresholdType.parse(thresholdType);
    }
    public boolean waivesSkuMinimumFor(int selectedOfferCount) {
        return waiveSkuMinimum && selectedOfferCount >= 2;
    }

    public void validate(List<WholesaleOffer> offers, Map<String, Integer> quantityByOfferId) {
        require(enabled, WholesaleErrorCode.MIXED_POLICY_DISABLED);
        require(!offers.isEmpty(), WholesaleErrorCode.EMPTY_MIXED_GROUP);
        boolean skuMinimumWaived = waivesSkuMinimumFor(offers.size());
        long groupThresholdTotal = 0;
        for (var offer : offers) {
            require(merchantId.equals(offer.merchantId()) && id.equals(offer.mixedGroupId()),
                    WholesaleErrorCode.MIXED_GROUP_MISMATCH);
            int quantity = quantityByOfferId.get(offer.id());
            long unitPriceCents = offer.unitPrice(quantity, skuMinimumWaived);
            if (thresholdTypeEnum().isQuantity()) {
                require(quantityUnit.equals(offer.unit()), WholesaleErrorCode.MIXED_UNIT_MISMATCH);
                groupThresholdTotal = Checks.addAmount(groupThresholdTotal, quantity);
            } else
                groupThresholdTotal = Checks.addAmount(groupThresholdTotal,
                        Checks.multiplyAmount(unitPriceCents, quantity));
        }
        require(groupThresholdTotal >= minimum, WholesaleErrorCode.MIXED_THRESHOLD_NOT_MET);
    }
}
