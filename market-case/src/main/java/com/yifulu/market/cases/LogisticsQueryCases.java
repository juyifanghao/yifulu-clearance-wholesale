package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.fulfillment.adapter.port.LogisticsTrackingPort;
import com.yifulu.market.domain.fulfillment.adapter.port.WaybillPort;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.merchant.model.aggregate.Merchant;
import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;

/** 物流轨迹查询与电子面单取号用例（统一鉴权与 fail-closed 转发）。 */
public final class LogisticsQueryCases {
    private final CaseSupport caseSupport;
    private final LogisticsTrackingPort tracking;
    private final WaybillPort waybill;

    public LogisticsQueryCases(CaseSupport support, LogisticsTrackingPort tracking, WaybillPort waybill) {
        this.caseSupport = support;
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

    public LogisticsTrackingPort.TrackingResult shipmentTracking(Actor trackingViewer, String shipmentId) {
        record QueryInput(
                String carrier,
                String trackingNo,
                String phoneTail,
                String receiverAddress,
                Instant shippedAt,
                boolean received) {}
        var input = caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, trackingViewer);
            var shipment = tx.get(Shipment.class, Checks.text(shipmentId, "SHIPMENT", 80));
            boolean allowed = shipment.ownerId().equals(trackingViewer.userId())
                    || caseSupport.hasMerchantAny(tx, trackingViewer, shipment.merchantId(),
                            Set.of("merchant.order.read", "merchant.order.ship", "merchant.aftersales.read"))
                    || (shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                            && !shipment.supplierId().isEmpty()
                            && caseSupport.isActiveSupplierMember(tx, trackingViewer, shipment.supplierId()))
                    || caseSupport.hasPlatformAny(tx, trackingViewer,
                            Set.of("platform.order.read", "platform.aftersales.decide", "platform.payment.verify"));
            require(allowed, "NOT_FOUND");
            require(shipment.method() == DeliveryMethod.SHIP, "PICKUP_HAS_NO_TRACKING");
            var order = tx.get(TradeOrder.class, shipment.orderId());
            String phone = order.delivery().phone();
            String tail = phone != null && phone.length() >= 4 ? phone.substring(phone.length() - 4) : "";
            String carrierKey = shipment.carrierCode() != null && !shipment.carrierCode().isBlank()
                    ? shipment.carrierCode()
                    : shipment.carrier();
            return new QueryInput(
                    carrierKey,
                    shipment.trackingNo(),
                    tail,
                    order.delivery().address(),
                    order.createdAt(),
                    "RECEIVED".equals(shipment.state()));
        });
        require(trackingConfigured(), "LOGISTICS_TRACKING_NOT_CONFIGURED");
        return tracking.queryShipment(
                input.carrier(),
                input.trackingNo(),
                input.phoneTail(),
                input.receiverAddress(),
                input.shippedAt(),
                input.received());
    }

    public WaybillPort.WaybillResult issueWaybill(Actor fulfillmentOperator, ScalarRequests.WaybillIssue command) {
        Checks.notNull(command, "WAYBILL_ISSUE");
        String carrierCode = Checks.text(command.carrierCode(), "CARRIER_CODE", 40);
        String supplierId = command.supplierId() == null ? "" : command.supplierId().strip();
        String dispatchId = command.dispatchId() == null ? "" : command.dispatchId().strip();

        WaybillPort.WaybillRequest req = caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, fulfillmentOperator);
            if (!supplierId.isEmpty() || !dispatchId.isEmpty()) {
                String supId = Checks.text(supplierId, "SUPPLIER", 80);
                String dispId = Checks.text(dispatchId, "DISPATCH", 80);
                var supplier = caseSupport.supplier(tx, fulfillmentOperator, supId);
                var dispatch = tx.get(FulfillmentDispatch.class, dispId);
                require(dispatch.supplierId().equals(supId), "NOT_FOUND");
                require(dispatch.state().equals("PENDING") || dispatch.state().equals("PARTIALLY_SHIPPED"),
                        "DISPATCH_NOT_SHIPPABLE");
                String itemSummary = dispatch.lines().get(0).title()
                        + (dispatch.lines().size() > 1 ? " 等" + dispatch.lines().size() + "款代发商品" : "");
                return new WaybillPort.WaybillRequest(
                        dispatch.merchantId(),
                        dispatch.orderId(),
                        carrierCode,
                        supplier.name(),
                        supplier.contactPhone(),
                        "源头合作厂家直发仓",
                        dispatch.receiver(),
                        dispatch.phone(),
                        dispatch.address(),
                        itemSummary);
            }
            String merchantId = Checks.text(command.merchantId(), "MERCHANT", 80);
            String orderId = Checks.text(command.orderId(), "ORDER", 80);
            Merchant merchant = caseSupport.merchant(tx, fulfillmentOperator, merchantId, "merchant.order.ship");
            var order = tx.get(TradeOrder.class, orderId);
            require(order.merchantId().equals(merchantId), "NOT_FOUND");
            require(order.paymentState().equals("PAID"), "PAYMENT_NOT_CONFIRMED");
            require(order.delivery().method() == DeliveryMethod.SHIP, "INVALID_DELIVERY");
            var storefront = tx.find(Storefront.class, merchantId).orElse(null);
            String senderName = storefront != null && !storefront.shopName().isBlank()
                    ? storefront.shopName()
                    : merchant.legalName();
            String senderPhone = storefront != null && !storefront.servicePhone().isBlank()
                    ? storefront.servicePhone()
                    : "400-800-1688";
            String senderAddr = storefront != null && !storefront.pickupAddress().isBlank()
                    ? storefront.pickupAddress()
                    : "商家自有中心仓";
            String itemSummary = order.lines().get(0).title()
                    + (order.lines().size() > 1 ? " 等" + order.lines().size() + "项批发商品" : "");
            return new WaybillPort.WaybillRequest(
                    merchantId,
                    orderId,
                    carrierCode,
                    senderName,
                    senderPhone,
                    senderAddr,
                    order.delivery().receiver(),
                    order.delivery().phone(),
                    order.delivery().address(),
                    itemSummary);
        });
        require(waybillConfigured(), "WAYBILL_NOT_CONFIGURED");
        return waybill.create(req);
    }
}
