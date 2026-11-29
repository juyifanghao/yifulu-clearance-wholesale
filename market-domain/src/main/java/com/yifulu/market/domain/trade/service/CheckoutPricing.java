package com.yifulu.market.domain.trade.service;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;

/** 报价快照中的行金额、命中规则与买家可见计算说明。 */
public final class CheckoutPricing {
    private CheckoutPricing() {
    }

    public static String clearanceBasis(ClearanceLot lot, String quotationId) {
        if (!quotationId.isBlank())
            return "NEGOTIATED_GOODS_TOTAL";
        return lot.saleMode().equals("TAKE_ALL") ? "LOT_TOTAL" : "PIECE_PRICE";
    }

    public static LinePricing clearanceBreakdown(ClearanceLot lot, OrderLine line) {
        var quotationId = line.quotationId();
        int quantity = line.quantity();
        long goodsTotalCents = line.goodsCents();
        String pricingExplanation = !quotationId.isBlank()
                ? "清仓议价单 " + quotationId + " 锁定商品总价 " + goodsTotalCents + " 分（原挂牌价 " + lot.unitOrLotPriceCents()
                        + " 分）"
                : lot.saleMode().equals("TAKE_ALL")
                        ? "清仓整批一口价（固定1批，包含全部资产明细，不按资产件数相乘）"
                        : "清仓按件计价：单价 " + lot.unitOrLotPriceCents() + " 分 × " + quantity + " 件";
        return new LinePricing(lot.id(), line.listingId(), "CLEARANCE", line.priceBasis(), quantity, 1,
                1, 1,
                lot.unitOrLotPriceCents(), goodsTotalCents, "", false, pricingExplanation);
    }

    public static LinePricing wholesaleBreakdown(WholesaleOffer offer, OrderLine line, WholesaleOffer.Tier tier,
            boolean skuMinimumWaived) {
        int quantity = line.quantity();
        long unitPriceCents = tier.unitPriceCents();
        long lineTotalCents = line.goodsCents();
        String ruleCode = offer.mixedGroupId().isBlank()
                ? "TIER_STANDARD"
                : (skuMinimumWaived ? "TIER_MIXED_WAIVED" : "TIER_MIXED_GROUP");
        String pricingExplanation = "命中阶梯 >=" + tier.threshold() + offer.unit() + " 单价 " + unitPriceCents
                + " 分"
                + (offer.mixedGroupId().isBlank()
                        ? "（单SKU起批 " + offer.minOrderQty() + offer.unit() + "，步进 " + offer.purchaseStep()
                                + offer.unit() + "）"
                        : (skuMinimumWaived
                                ? "（混批组 " + offer.mixedGroupId() + " 达标并豁免单SKU起批 " + offer.minOrderQty()
                                        + offer.unit() + "，按步进 " + offer.purchaseStep() + offer.unit()
                                        + " 校验）"
                                : "（混批组 " + offer.mixedGroupId() + " 达标，单SKU仍须满足起批 " + offer.minOrderQty()
                                        + offer.unit() + " 与步进 " + offer.purchaseStep() + offer.unit()
                                        + "）"));
        return new LinePricing(offer.id(), offer.id(), "WHOLESALE", ruleCode, quantity,
                offer.minOrderQty(),
                offer.purchaseStep(), tier.threshold(), unitPriceCents, lineTotalCents,
                offer.mixedGroupId(), skuMinimumWaived, pricingExplanation);
    }
}
