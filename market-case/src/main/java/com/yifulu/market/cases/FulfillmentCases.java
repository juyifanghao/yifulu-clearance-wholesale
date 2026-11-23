package com.yifulu.market.cases;

import com.yifulu.market.domain.fulfillment.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.Shipment;
import com.yifulu.market.domain.merchant.Supplier;
import com.yifulu.market.domain.operations.Records.AuditEntry;
import com.yifulu.market.domain.operations.Records.CommandReceipt;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.trade.*;
import com.yifulu.market.types.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import static com.yifulu.market.types.BusinessException.require;

/** 发货、自提、收货、供应商门户/API回传发货与单号更正；禁止跨履约主体混装同一包裹。 */
public final class FulfillmentCases {
    private final CaseSupport s;

    public FulfillmentCases(CaseSupport support) {
        this.s = support;
    }

    public Shipment ship(Actor a, String key, Commands.Ship c) {
        return s.write(a, "CreateShipment", key, c, Shipment.class,
                tx -> s.merchant(tx, a, tx.get(TradeOrder.class, c.orderId()).merchantId(), "merchant.order.ship"),
                tx -> createOrderShipment(tx, a, c.orderId(), c.quantities(), c.carrier(), c.carrierCode(),
                        c.trackingNo(), c.pickupLocation(), c.pickupExpiresAt(), "OPS_MANUAL", ""));
    }

    /** 供应商门户账号对自己名下代发单录入单号。 */
    public Shipment dispatchShip(Actor a, String key, Commands.DispatchShip c) {
        return s.write(a, "SupplierPortalShip", key, c, Shipment.class,
                tx -> {
                    var dispatch = tx.get(FulfillmentDispatch.class, c.dispatchId());
                    s.supplier(tx, a, dispatch.supplierId());
                },
                tx -> {
                    var dispatch = tx.get(FulfillmentDispatch.class, c.dispatchId());
                    require(c.quantities() != null && !c.quantities().isEmpty(), "EMPTY_SHIPMENT");
                    for (String lineId : c.quantities().keySet())
                        dispatch.line(lineId);
                    var order = tx.get(TradeOrder.class, dispatch.orderId());
                    require(order.delivery().method() == DeliveryMethod.SHIP, "DROPSHIP_PICKUP_NOT_SUPPORTED");
                    return createOrderShipment(tx, a, dispatch.orderId(), c.quantities(), c.carrier(), c.carrierCode(),
                            c.trackingNo(), null, null, "SUPPLIER_PORTAL", "");
                });
    }

    /**
     * 供应商外部 ERP / 打单系统通过 API 密钥回传物流单号。
     * 按 (supplierId, externalShipmentNo) 幂等；不依赖人员登录态。
     */
    public Shipment supplierApiShip(String supplierId, String rawApiKey, Commands.SupplierApiShip c) {
        if (supplierId == null || supplierId.isBlank() || rawApiKey == null || rawApiKey.isBlank()) {
            throw new BusinessException("UNAUTHORIZED");
        }
        Checks.text(c.dispatchId(), "DISPATCH_ID", 80);
        String extNo = Checks.text(c.externalShipmentNo(), "EXTERNAL_SHIPMENT_NO", 100);
        String fingerprint = s.security.hash(s.codec.encode(c));
        String receiptId = s.security.hash("SUPPLIER_API\n" + supplierId.strip() + "\n" + extNo);
        return s.uow.transact(tx -> {
            var supplier = tx.find(Supplier.class, supplierId.strip())
                    .orElseThrow(() -> new BusinessException("UNAUTHORIZED"));
            if (!supplier.active()) {
                throw new BusinessException("SUPPLIER_DISABLED");
            }
            if (supplier.apiKeyHash().isBlank() || !MessageDigest.isEqual(
                    supplier.apiKeyHash().getBytes(StandardCharsets.UTF_8),
                    s.security.hash(rawApiKey.strip()).getBytes(StandardCharsets.UTF_8))) {
                throw new BusinessException("UNAUTHORIZED");
            }
            var prior = tx.find(CommandReceipt.class, receiptId);
            if (prior.isPresent()) {
                require(prior.get().fingerprint().equals(fingerprint), "IDEMPOTENCY_CONFLICT");
                return s.codec.decode(prior.get().resultJson(), Shipment.class);
            }
            var dispatch = tx.find(FulfillmentDispatch.class, c.dispatchId())
                    .orElseThrow(() -> new BusinessException("NOT_FOUND"));
            require(dispatch.supplierId().equals(supplier.id()), "NOT_FOUND");
            require(c.quantities() != null && !c.quantities().isEmpty(), "EMPTY_SHIPMENT");
            for (String lineId : c.quantities().keySet())
                dispatch.line(lineId);
            var order = tx.get(TradeOrder.class, dispatch.orderId());
            require(order.delivery().method() == DeliveryMethod.SHIP, "DROPSHIP_PICKUP_NOT_SUPPORTED");
            Actor apiActor = new Actor("supplier:" + supplier.id());
            var shipment = createOrderShipment(tx, apiActor, dispatch.orderId(), c.quantities(),
                    c.carrier(), c.carrierCode(), c.trackingNo(), null, null, "SUPPLIER_API", extNo);
            tx.save(new CommandReceipt(receiptId, 0, apiActor.userId(), "SupplierApiShip", fingerprint,
                    Shipment.class.getSimpleName(), s.codec.encode(shipment), s.now()), -1);
            tx.save(new AuditEntry(s.id("audit"), 0, apiActor.userId(), shipment.merchantId(),
                    "SupplierApiShip", Shipment.class.getSimpleName(), shipment.id(),
                    s.security.hash(extNo), s.now()), -1);
            return shipment;
        });
    }

    /** 买家签收前允许运营或对应代发供应商更正一次单号，并写审计与 Outbox 事件。 */
    public Shipment correctTracking(Actor a, String key, Commands.CorrectTracking c) {
        return s.write(a, "CorrectShipmentTracking", key, c, Shipment.class,
                tx -> {
                    var shipment = tx.get(Shipment.class, c.shipmentId());
                    boolean ops = s.hasMerchantPermission(tx, a, shipment.merchantId(), "merchant.order.ship");
                    boolean sup = shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                            && s.isActiveSupplierMember(tx, a, shipment.supplierId());
                    require(ops || sup, "FORBIDDEN");
                },
                tx -> {
                    Checks.text(c.reason(), "REASON", 500);
                    var old = tx.get(Shipment.class, c.shipmentId());
                    var next = old.correctTracking(c.carrier(), c.carrierCode(), c.trackingNo());
                    tx.save(next, old.version());
                    s.emit(tx, a, "ShipmentTrackingCorrected", next);
                    return next;
                });
    }

    private Shipment createOrderShipment(
            Repository tx,
            Actor actor,
            String orderId,
            Map<String, Integer> quantities,
            String rawCarrier,
            String rawCarrierCode,
            String rawTrackingNo,
            String rawPickupLocation,
            Instant pickupExpiresAt,
            String trackingSource,
            String externalShipmentNo) {
        var order = tx.get(TradeOrder.class, orderId);
        var next = order.ship(quantities);

        // 校验同一包裹不可混装不同履约主体（公司仓与供应商，或供应商A与供应商B）
        FulfillmentMode fulfillmentMode = null;
        String supplierId = null;
        for (String lineId : quantities.keySet()) {
            OrderLine line = order.line(lineId);
            if (fulfillmentMode == null) {
                fulfillmentMode = line.fulfillmentMode();
                supplierId = line.supplierId();
            } else {
                require(fulfillmentMode == line.fulfillmentMode() && supplierId.equals(line.supplierId()),
                        "MIXED_FULFILLMENT_OWNER_IN_SHIPMENT");
            }
        }
        String dispatchId = "";
        if (fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP) {
            var optDispatchId = tx.claimOwner("orderSupplierDispatch", order.id() + ":" + supplierId);
            if (optDispatchId.isPresent()) {
                dispatchId = optDispatchId.get();
                var dispatch = tx.get(FulfillmentDispatch.class, dispatchId);
                var nextDispatch = dispatch.recordShipped(quantities);
                tx.save(nextDispatch, dispatch.version());
            }
        }

        String id = s.id("ship");
        DeliveryMethod method = order.delivery().method();
        String hash = "";
        String carrier = rawCarrier;
        String trackingNo = rawTrackingNo;
        String pickupLocation = rawPickupLocation;
        String carrierCode = rawCarrierCode == null ? "" : rawCarrierCode.strip();
        if (method == DeliveryMethod.SHIP) {
            carrier = Checks.text(carrier, "CARRIER", 80);
            trackingNo = Checks.text(trackingNo, "TRACKING", 100);
        } else {
            require(fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP, "DROPSHIP_PICKUP_NOT_SUPPORTED");
            String requestedLocation = pickupLocation == null ? "" : pickupLocation.strip();
            boolean useSnapped = requestedLocation.isEmpty()
                    || (requestedLocation.equals("默认仓 · 自提区") && !order.delivery().pickupPointId().isBlank());
            if (useSnapped) {
                String snapped = !order.delivery().pickupPointName().isBlank()
                        ? order.delivery().pickupPointName() + " · " + order.delivery().address()
                        : order.delivery().address();
                pickupLocation = Checks.text(snapped, "PICKUP_LOCATION", 500);
            } else {
                pickupLocation = Checks.text(requestedLocation, "PICKUP_LOCATION", 500);
            }
            require(pickupExpiresAt != null && pickupExpiresAt.isAfter(s.now()), "INVALID_PICKUP_EXPIRY");
            hash = s.security.hash(s.security.pickupCode(id));
        }
        var shipment = new Shipment(id, 0, order.ownerId(), order.merchantId(), order.id(), method,
                quantities, Map.of(), carrier, trackingNo, pickupLocation, pickupExpiresAt, hash,
                method == DeliveryMethod.SHIP ? "SHIPPED" : "READY",
                fulfillmentMode, supplierId, dispatchId, trackingSource, carrierCode, externalShipmentNo,
                0, "", "");
        tx.save(shipment, -1);
        tx.save(next, order.version());
        s.emit(tx, actor, method == DeliveryMethod.SHIP ? "GoodsShipped" : "PickupPrepared", shipment);
        return shipment;
    }

    public Shipment receive(Actor a, String key, Commands.Receive c) {
        return s.write(a, "ConfirmGoodsReceipt", key, c, Shipment.class,
                tx -> s.owner(a, tx.get(Shipment.class, c.shipmentId())),
                tx -> {
                    var old = tx.get(Shipment.class, c.shipmentId());
                    var result = old.receive(c.cumulative());
                    if (result.shipment() == old)
                        return old;
                    var order = tx.get(TradeOrder.class, old.orderId());
                    var next = order.receiveDelta(result.delta());
                    tx.save(next, order.version());
                    tx.save(result.shipment(), old.version());
                    s.emit(tx, a, "GoodsReceived", result.shipment());
                    return result.shipment();
                });
    }

    public String pickupCode(Actor a, String shipmentId) {
        return s.uow.readOnly(tx -> {
            s.user(tx, a);
            var shipment = tx.get(Shipment.class, shipmentId);
            s.owner(a, shipment);
            require(shipment.method() == DeliveryMethod.PICKUP
                    && shipment.state().equals("READY")
                    && s.now().isBefore(shipment.pickupExpiresAt()), "PICKUP_CODE_UNAVAILABLE");
            return s.security.pickupCode(shipment.id());
        });
    }

    public Shipment pickup(Actor a, String key, Commands.Pickup c) {
        return s.write(a, "VerifyPickupCode", key, new Commands.Pickup(c.shipmentId(), s.security.hash(c.code())),
                Shipment.class,
                tx -> s.merchant(tx, a, tx.get(Shipment.class, c.shipmentId()).merchantId(), "merchant.pickup.verify"),
                tx -> {
                    var old = tx.get(Shipment.class, c.shipmentId());
                    var order = tx.get(TradeOrder.class, old.orderId());
                    require(order.refundBudget().held() == 0, "AFTERSALES_BLOCKS_HANDOVER");
                    var next = old.handover(s.security.hash(c.code()), s.now());
                    var completed = order.receiveDelta(old.quantities());
                    tx.save(next, old.version());
                    tx.save(completed, order.version());
                    s.emit(tx, a, "GoodsHandedOver", next);
                    s.emit(tx, a, "GoodsReceived", next);
                    return next;
                });
    }
}
