package com.yifulu.market.cases;

import com.yifulu.market.domain.fulfillment.*;
import com.yifulu.market.domain.shared.Actor;
import com.yifulu.market.domain.shared.DeliveryMethod;
import com.yifulu.market.domain.trade.TradeOrder;
import com.yifulu.market.types.Checks;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 物流轨迹查询与电子面单就绪状态用例（统一鉴权与 fail-closed 转发）。 */
public final class LogisticsQueryCases {
    private final CaseSupport s;
    private final LogisticsTrackingPort tracking;
    private final WaybillPort waybill;

    public LogisticsQueryCases(CaseSupport support, LogisticsTrackingPort tracking, WaybillPort waybill) {
        this.s = support;
        this.tracking = tracking;
        this.waybill = waybill;
    }

    public String trackingProvider() {
        return tracking == null ? "NONE" : tracking.providerName();
    }

    public boolean trackingConfigured() {
        return tracking != null && tracking.configured();
    }

    public String waybillProvider() {
        return waybill == null ? "NONE" : waybill.providerName();
    }

    public boolean waybillConfigured() {
        return waybill != null && waybill.configured();
    }

    public LogisticsTrackingPort.TrackingResult shipmentTracking(Actor a, String shipmentId) {
        record QueryInput(String carrier, String trackingNo, String phoneTail) {}
        var input = s.uow.readOnly(tx -> {
            s.user(tx, a);
            var shipment = tx.get(Shipment.class, Checks.text(shipmentId, "SHIPMENT", 80));
            boolean allowed = shipment.ownerId().equals(a.userId())
                    || s.hasMerchantAny(tx, a, shipment.merchantId(),
                            Set.of("merchant.order.read", "merchant.order.ship", "merchant.aftersales.read"))
                    || s.hasPlatformAny(tx, a,
                            Set.of("platform.order.read", "platform.aftersales.decide", "platform.payment.verify"));
            require(allowed, "NOT_FOUND");
            require(shipment.method() == DeliveryMethod.SHIP, "PICKUP_HAS_NO_TRACKING");
            var order = tx.get(TradeOrder.class, shipment.orderId());
            String phone = order.delivery().phone();
            String tail = phone != null && phone.length() >= 4 ? phone.substring(phone.length() - 4) : "";
            String carrierKey = shipment.carrierCode() != null && !shipment.carrierCode().isBlank()
                    ? shipment.carrierCode()
                    : shipment.carrier();
            return new QueryInput(carrierKey, shipment.trackingNo(), tail);
        });
        require(trackingConfigured(), "LOGISTICS_TRACKING_NOT_CONFIGURED");
        return tracking.query(input.carrier(), input.trackingNo(), input.phoneTail());
    }
}
