package com.yifulu.market;

import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.service.CheckoutFreight;
import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CheckoutPricingRulesTest {
    @Test
    void freightTakesOneMaximumPerProductAndIgnoresLineOrder() {
        var freight = new CheckoutFreight();
        freight.include("product-a", 120);
        freight.include("product-b", 30);
        freight.include("product-a", 200);
        freight.include("product-a", 80);
        assertEquals(230L, freight.totalCents(DeliveryMethod.SHIP));
        assertEquals(0L, freight.totalCents(DeliveryMethod.PICKUP));
    }

    @Test
    void aSingleSkuNeverQualifiesForAMixedGroupWaiver() {
        var enabled = new MixedBatchPolicy("group", 0, "merchant", "QUANTITY", 10, true, "件", true);
        var noWaiver = new MixedBatchPolicy("group", 0, "merchant", "QUANTITY", 10, false, "件", true);
        assertFalse(enabled.waivesSkuMinimumFor(1));
        assertTrue(enabled.waivesSkuMinimumFor(2));
        assertFalse(noWaiver.waivesSkuMinimumFor(2));
    }
}
