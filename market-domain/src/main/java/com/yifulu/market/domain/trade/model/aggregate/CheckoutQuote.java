package com.yifulu.market.domain.trade.model.aggregate;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.domain.trade.model.valobj.Delivery;
import com.yifulu.market.domain.trade.model.valobj.LinePricing;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.AggregateCode;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import static com.yifulu.market.types.BusinessException.require;
/** 已持久化的短期结算快照。不是锁货，提交时必须复核所有绑定版本。 */
@AggregateCode("CheckoutQuote")
public record CheckoutQuote(String id, long version, String ownerId, String merchantId, String scene,
        List<OrderLine> lines,
        List<LinePricing> pricingBreakdown, Delivery delivery, long goodsCents, long freightCents, long totalCents,
        Map<String, Long> boundVersions, String payeeRef, Instant expiresAt, boolean fromCart,
        String sellerType) implements Aggregate {
    public CheckoutQuote {
        Checks.amount(goodsCents);
        Checks.amount(freightCents);
        Checks.amount(totalCents);
        require(Checks.addAmount(goodsCents, freightCents) == totalCents, TradeErrorCode.ORDER_AMOUNT_MISMATCH);
        lines = List.copyOf(lines);
        pricingBreakdown = pricingBreakdown == null ? List.of() : List.copyOf(pricingBreakdown);
        boundVersions = Collections.unmodifiableMap(new TreeMap<>(boundVersions));
        sellerType = sellerType == null ? "" : sellerType.strip();
    }
    public CheckoutQuote(String id, long version, String ownerId, String merchantId, String scene,
            List<OrderLine> lines,
            List<LinePricing> pricingBreakdown, Delivery delivery, long goodsCents, long freightCents, long totalCents,
            Map<String, Long> boundVersions, String payeeRef, Instant expiresAt, boolean fromCart) {
        this(id, version, ownerId, merchantId, scene, lines, pricingBreakdown, delivery, goodsCents, freightCents,
                totalCents, boundVersions, payeeRef, expiresAt, fromCart, "");
    }
    public CheckoutQuote(String id, long version, String ownerId, String merchantId, String scene,
            List<OrderLine> lines,
            List<LinePricing> pricingBreakdown, Delivery delivery, long goodsCents, long freightCents, long totalCents,
            Map<String, Long> boundVersions, String payeeRef, Instant expiresAt) {
        this(id, version, ownerId, merchantId, scene, lines, pricingBreakdown, delivery, goodsCents, freightCents,
                totalCents, boundVersions, payeeRef, expiresAt, false, "");
    }
    public CheckoutQuote(String id, long version, String ownerId, String merchantId, String scene,
            List<OrderLine> lines,
            Delivery delivery, long goodsCents, long freightCents, long totalCents,
            Map<String, Long> boundVersions, String payeeRef, Instant expiresAt) {
        this(id, version, ownerId, merchantId, scene, lines, List.of(), delivery, goodsCents, freightCents, totalCents,
                boundVersions, payeeRef, expiresAt, false, "");
    }

    public MarketScene sceneEnum() {
        return MarketScene.parse(scene);
    }
}
