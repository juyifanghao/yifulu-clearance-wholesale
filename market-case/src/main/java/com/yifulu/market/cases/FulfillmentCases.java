package com.yifulu.market.cases;

import com.yifulu.market.domain.fulfillment.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.Shipment;
import com.yifulu.market.domain.fulfillment.WechatShippingSync;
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
    private static final long PICKUP_WINDOW_MS = 5 * 60 * 1000L;
    private static final int MAX_PICKUP_FAILURES = 8;
    private static final int MAX_PICKUP_LRU_ENTRIES = 10_000;
    private final CaseSupport s;
    private final LinkedHashMap<String, List<PickupAttemptSlot>> pickupFailures = new LinkedHashMap<>(128, 0.75f, true);

    private static final class PickupAttemptSlot {
        final long timestampMs;

        PickupAttemptSlot(long timestampMs) {
            this.timestampMs = timestampMs;
        }
    }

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

    public String authenticateSupplierApi(String rawSupplierId, String rawApiKey) {
        if (rawSupplierId == null || rawSupplierId.isBlank() || rawApiKey == null || rawApiKey.isBlank()) {
            throw new BusinessException("UNAUTHORIZED");
        }
        String trimmedId = rawSupplierId.strip();
        if (trimmedId.length() > 120 || rawApiKey.length() > 512) {
            throw new BusinessException("UNAUTHORIZED");
        }
        byte[] candidateHash = s.security.hash(rawApiKey.strip()).getBytes(StandardCharsets.UTF_8);
        return s.uow.readOnly(tx -> authenticatedSupplier(tx, trimmedId, candidateHash).id());
    }

    private Supplier authenticatedSupplier(ReadRepository tx, String id, byte[] candidateHash) {
        var supplier = tx.find(Supplier.class, id).orElseThrow(() -> new BusinessException("UNAUTHORIZED"));
        if (supplier.apiKeyHash().isBlank() || !MessageDigest.isEqual(
                supplier.apiKeyHash().getBytes(StandardCharsets.UTF_8), candidateHash))
            throw new BusinessException("UNAUTHORIZED");
        require(supplier.active(), "SUPPLIER_DISABLED");
        return supplier;
    }

    private FulfillmentDispatch ownedDispatch(ReadRepository tx, Supplier supplier, String dispatchId) {
        return tx.find(FulfillmentDispatch.class, dispatchId)
                .filter(dispatch -> dispatch.supplierId().equals(supplier.id()))
                .orElseThrow(() -> new BusinessException("NOT_FOUND"));
    }

    private Shipment replayShipment(ReadRepository tx, Supplier supplier, CommandReceipt prior,
            CaseSupport.ReceiptIdentity receipt, String requestedDispatch) {
        return s.authorizedReplay(tx, prior, receipt, Shipment.class,
                repo -> ownedDispatch(repo, supplier, requestedDispatch), (repo, shipment) -> {
                    require(shipment.supplierId().equals(supplier.id()), "NOT_FOUND");
                    // Older shipments can lack a dispatch ID when the order/supplier claim was absent.
                    String dispatchId = shipment.dispatchId().isEmpty() ? requestedDispatch : shipment.dispatchId();
                    var dispatch = ownedDispatch(repo, supplier, dispatchId);
                    require(dispatch.merchantId().equals(shipment.merchantId())
                            && dispatch.orderId().equals(shipment.orderId()), "NOT_FOUND");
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
        String normalizedId = supplierId.strip();
        byte[] candidateHash = s.security.hash(rawApiKey.strip()).getBytes(StandardCharsets.UTF_8);
        String receiptId = s.security.hash("SUPPLIER_API\n" + normalizedId + "\n" + extNo);
        var receipt = new CaseSupport.ReceiptIdentity(receiptId, fingerprint);
        boolean[] authorized = {false};
        try {
            return s.uow.transact(tx -> {
                authorized[0] = false;
                var supplier = authenticatedSupplier(tx, normalizedId, candidateHash);
                authorized[0] = true;
                var prior = tx.find(CommandReceipt.class, receiptId);
                if (prior.isPresent())
                    return replayShipment(tx, supplier, prior.get(), receipt, c.dispatchId());
                var dispatch = ownedDispatch(tx, supplier, c.dispatchId());
                require(c.quantities() != null && !c.quantities().isEmpty(), "EMPTY_SHIPMENT");
                for (String lineId : c.quantities().keySet())
                    dispatch.line(lineId);
                var order = tx.get(TradeOrder.class, dispatch.orderId());
                require(order.delivery().method() == DeliveryMethod.SHIP, "DROPSHIP_PICKUP_NOT_SUPPORTED");
                Actor apiActor = new Actor("supplier:" + supplier.id());
                var shipment = createOrderShipment(tx, apiActor, dispatch.orderId(), c.quantities(),
                        c.carrier(), c.carrierCode(), c.trackingNo(), null, null, "SUPPLIER_API", extNo);
                tx.save(new CommandReceipt(receiptId, 0, apiActor.userId(), "SupplierApiShip", fingerprint,
                        Aggregate.typeCode(Shipment.class), s.codec.encode(shipment), s.now()), -1);
                tx.save(new AuditEntry(s.id("audit"), 0, apiActor.userId(), shipment.merchantId(),
                        "SupplierApiShip", Aggregate.typeCode(Shipment.class), shipment.id(),
                        s.security.hash(extNo), s.now()), -1);
                return shipment;
            });
        } catch (BusinessException ex) {
            if (authorized[0] && !ex.code().equals("IDEMPOTENCY_CONFLICT")
                    && !ex.code().equals("IDEMPOTENCY_TYPE_CONFLICT")) {
                var committed = s.uow.readOnly(tx -> tx.find(CommandReceipt.class, receiptId)
                        .map(prior -> replayShipment(tx, authenticatedSupplier(tx, normalizedId, candidateHash), prior,
                                receipt, c.dispatchId())));
                if (committed.isPresent())
                    return committed.get();
            }
            throw ex;
        }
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
                    var old = tx.getForUpdate(Shipment.class, c.shipmentId());
                    var next = old.correctTracking(c.carrier(), c.carrierCode(), c.trackingNo());
                    tx.save(next, old.version());
                    String syncId = WechatShippingSync.idForShipment(next.id());
                    tx.findForUpdate(WechatShippingSync.class, syncId).ifPresent(existingSync -> {
                        String expressCompany = WechatShippingSync.resolveExpressCompany(
                                next.carrierCode(), next.carrier());
                        var requeued = existingSync.updateCorrectedTracking(expressCompany, next.trackingNo(), s.now());
                        tx.save(requeued, existingSync.version());
                    });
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
        var order = tx.getForUpdate(TradeOrder.class, orderId);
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
                var dispatch = tx.getForUpdate(FulfillmentDispatch.class, dispatchId);
                var nextDispatch = dispatch.recordShipped(quantities, order.refundBudget().unshippedRefundedQty());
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
            if (carrierCode.isEmpty())
                carrierCode = Shipment.inferCarrierCode(carrier);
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
                    s.lockActiveUser(tx, a);
                    var peek = tx.get(Shipment.class, c.shipmentId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var old = tx.getForUpdate(Shipment.class, c.shipmentId());
                    var result = old.receive(c.cumulative());
                    if (result.shipment() == old)
                        return old;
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
            var order = tx.get(TradeOrder.class, shipment.orderId());
            validatePickupOrderState(order, shipment);
            return s.security.pickupCode(shipment.id());
        });
    }

    public String verifyPickupAccessForLookup(Actor a, String rawMerchantId) {
        String merchantId = Checks.text(rawMerchantId, "MERCHANT", 80);
        s.uow.readOnly(tx -> {
            s.user(tx, a);
            s.merchant(tx, a, merchantId, "merchant.pickup.verify");
            return null;
        });
        return merchantId;
    }

    public String verifyPickupAccessForShipment(Actor a, String rawShipmentId) {
        String shipmentId = Checks.text(rawShipmentId, "SHIPMENT", 80);
        return s.uow.readOnly(tx -> {
            s.user(tx, a);
            var shipment = tx.get(Shipment.class, shipmentId);
            s.merchant(tx, a, shipment.merchantId(), "merchant.pickup.verify");
            return shipment.merchantId();
        });
    }

    public Map<String, Object> lookupPickupByCode(Actor a, String rawMerchantId, String rawCode) {
        String merchantId = verifyPickupAccessForLookup(a, rawMerchantId);
        Runnable releaseSlot = reservePickupAttempt(a.userId() + "|" + merchantId);
        boolean invalidCode = false;
        try {
            return s.uow.readOnly(tx -> {
                s.user(tx, a);
                s.merchant(tx, a, merchantId, "merchant.pickup.verify");
                String code = rawCode == null ? "" : rawCode.strip();
                if (!code.matches("\\d{8}")) {
                    throw new BusinessException("INVALID_PICKUP_CODE");
                }
                byte[] targetHash = s.security.hash(code).getBytes(StandardCharsets.UTF_8);
                Shipment matched = null;
                String cursor = null;
                do {
                    var page = tx.query(Shipment.class, new Repository.Query(null, merchantId, "READY", cursor, 100));
                    for (var sh : page) {
                        if (sh.method() == DeliveryMethod.PICKUP
                                && !sh.pickupHash().isEmpty()
                                && MessageDigest.isEqual(sh.pickupHash().getBytes(StandardCharsets.UTF_8),
                                        targetHash)) {
                            matched = sh;
                            break;
                        }
                    }
                    cursor = matched == null && page.size() == 100 ? page.get(page.size() - 1).id() : null;
                } while (cursor != null);
                if (matched == null) {
                    throw new BusinessException("INVALID_PICKUP_CODE");
                }
                require(matched.state().equals("READY"), "PICKUP_ALREADY_USED_OR_UNAVAILABLE");
                require(s.now().isBefore(matched.pickupExpiresAt()), "PICKUP_CODE_EXPIRED");
                var order = tx.get(TradeOrder.class, matched.orderId());
                validatePickupOrderState(order, matched);
                var lines = new ArrayList<Map<String, Object>>();
                for (var line : order.lines()) {
                    Integer shipmentQty = matched.quantities().get(line.lineId());
                    if (shipmentQty == null)
                        continue;
                    var row = new LinkedHashMap<String, Object>();
                    row.put("lineId", line.lineId());
                    row.put("title", line.title());
                    row.put("shipmentQty", shipmentQty);
                    row.put("orderedQty", line.quantity());
                    row.put("receivedQty", order.received().getOrDefault(line.lineId(), 0));
                    lines.add(row);
                }
                boolean willCompleteOrder = order.receiveDelta(matched.quantities()).state().equals("COMPLETED");
                var out = new LinkedHashMap<String, Object>();
                out.put("shipmentId", matched.id());
                out.put("orderId", order.id());
                out.put("merchantId", matched.merchantId());
                out.put("receiver", order.delivery().receiver());
                out.put("phone", order.delivery().phone());
                out.put("pickupLocation", matched.pickupLocation());
                out.put("pickupExpiresAt", matched.pickupExpiresAt());
                out.put("lines", lines);
                out.put("willCompleteOrder", willCompleteOrder);
                return out;
            });
        } catch (BusinessException ex) {
            if ("INVALID_PICKUP_CODE".equals(ex.code())) {
                invalidCode = true;
            }
            throw ex;
        } finally {
            if (!invalidCode) {
                releaseSlot.run();
            }
        }
    }

    public Shipment pickup(Actor a, String key, Commands.Pickup c) {
        if (c == null) {
            throw new IllegalArgumentException("Missing pickup payload");
        }
        String merchantId = verifyPickupAccessForShipment(a, c.shipmentId());
        String normalizedCode = c.code() == null ? "" : c.code().strip();
        Runnable releaseSlot = reservePickupAttempt(a.userId() + "|" + merchantId);
        boolean invalidCode = false;
        try {
            return s.write(a, "VerifyPickupCode", key,
                    new Commands.Pickup(c.shipmentId(), s.security.hash(normalizedCode)),
                    Shipment.class,
                    tx -> s.merchant(tx, a, tx.get(Shipment.class, c.shipmentId()).merchantId(),
                            "merchant.pickup.verify"),
                    tx -> {
                        var peek = tx.get(Shipment.class, c.shipmentId());
                        var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                        var old = tx.getForUpdate(Shipment.class, c.shipmentId());
                        require(old.method() == DeliveryMethod.PICKUP && old.state().equals("READY"),
                                "PICKUP_ALREADY_USED_OR_UNAVAILABLE");
                        validatePickupOrderState(order, old);
                        Shipment next = old.handover(s.security.hash(normalizedCode), s.now());
                        var completed = order.receiveDelta(old.quantities());
                        tx.save(next, old.version());
                        tx.save(completed, order.version());
                        s.emit(tx, a, "GoodsHandedOver", next);
                        s.emit(tx, a, "GoodsReceived", next);
                        return next;
                    });
        } catch (BusinessException ex) {
            if ("INVALID_PICKUP_CODE".equals(ex.code())) {
                invalidCode = true;
            }
            throw ex;
        } finally {
            if (!invalidCode) {
                releaseSlot.run();
            }
        }
    }

    private synchronized Runnable reservePickupAttempt(String key) {
        long nowMs = s.now().toEpochMilli();
        List<PickupAttemptSlot> list = pickupFailures.get(key);
        if (list != null) {
            list.removeIf(slot -> nowMs - slot.timestampMs >= PICKUP_WINDOW_MS);
            if (list.size() >= MAX_PICKUP_FAILURES) {
                throw new BusinessException("RATE_LIMITED");
            }
        } else {
            if (pickupFailures.size() >= MAX_PICKUP_LRU_ENTRIES) {
                pickupFailures.entrySet().removeIf(e -> {
                    e.getValue().removeIf(slot -> nowMs - slot.timestampMs >= PICKUP_WINDOW_MS);
                    return e.getValue().isEmpty();
                });
                var it = pickupFailures.keySet().iterator();
                while (pickupFailures.size() >= MAX_PICKUP_LRU_ENTRIES && it.hasNext()) {
                    it.next();
                    it.remove();
                }
            }
            list = new ArrayList<>(MAX_PICKUP_FAILURES);
            pickupFailures.put(key, list);
        }
        var slot = new PickupAttemptSlot(nowMs);
        list.add(slot);
        return () -> releasePickupAttempt(key, slot);
    }

    private synchronized void releasePickupAttempt(String key, PickupAttemptSlot slot) {
        List<PickupAttemptSlot> list = pickupFailures.get(key);
        if (list == null) {
            return;
        }
        list.remove(slot);
        long nowMs = s.now().toEpochMilli();
        list.removeIf(item -> nowMs - item.timestampMs >= PICKUP_WINDOW_MS);
        if (list.isEmpty()) {
            pickupFailures.remove(key);
        }
    }

    private static void validatePickupOrderState(TradeOrder order, Shipment shipment) {
        require(order.refundBudget().held() == 0, "AFTERSALES_BLOCKS_HANDOVER");
        require(order.state().equals("ACTIVE"), "ORDER_NOT_ACTIVE");
        for (var e : shipment.quantities().entrySet()) {
            var line = order.line(e.getKey());
            int received = order.received().getOrDefault(line.lineId(), 0);
            int unshippedRefunded = order.refundBudget().unshippedRefundedQty().getOrDefault(line.lineId(), 0);
            require(Math.addExact(received, e.getValue()) <= line.quantity() - unshippedRefunded, "OVER_RECEIPT");
        }
    }
}
