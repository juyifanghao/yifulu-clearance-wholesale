package com.yifulu.market.domain.trade.model.valobj;
import com.yifulu.market.types.Checks;
/** 结算行价格命中规则与计算依据，供买家、商家及审计核对阶梯价、混批豁免或清仓议价规则。 */
public record LinePricing(String lineId, String listingId, String scene, String ruleCode,
        int quantity, int minOrderQty, int purchaseStep, int matchedTierThreshold,
        long unitPriceCents, long goodsCents, String mixedGroupId,
        boolean waiveSkuMinimum, String explanation) {
    public LinePricing {
        Checks.text(lineId, "LINE", 80);
        Checks.text(listingId, "LISTING", 80);
        Checks.text(scene, "SCENE", 30);
        Checks.text(ruleCode, "RULE_CODE", 60);
        Checks.qty(quantity);
        Checks.qty(minOrderQty);
        Checks.qty(purchaseStep);
        Checks.qty(matchedTierThreshold);
        Checks.amount(unitPriceCents);
        Checks.amount(goodsCents);
        mixedGroupId = mixedGroupId == null ? "" : mixedGroupId;
        Checks.text(explanation, "EXPLANATION", 500);
    }
}
