package com.yifulu.market.cases;
import com.yifulu.market.api.dto.ScalarRequests;

import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRecordingRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.operations.model.aggregate.Records.Evidence;
import com.yifulu.market.domain.operations.model.aggregate.Records.AuditEntry;
import com.yifulu.market.domain.operations.model.aggregate.Records.CommandReceipt;
import com.yifulu.market.domain.shared.*;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.types.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import java.util.function.Function;
import static com.yifulu.market.types.BusinessException.require;

/** 发货、自提、收货、供应商门户/API回传发货与单号更正；禁止跨履约主体混装同一包裹。 */
public final class FulfillmentCases {
    private static final long PICKUP_WINDOW_MS = 5 * 60 * 1000L;
    private static final int MAX_PICKUP_FAILURES = 8;
    private static final int MAX_PICKUP_LRU_ENTRIES = 10_000;
    private final CaseSupport caseSupport;
    private final Function<Repository, ShipmentRecordingRepository> shipmentRecording;
    private final LinkedHashMap<String, List<PickupAttemptSlot>> pickupFailures = new LinkedHashMap<>(128, 0.75f, true);

    private static final class PickupAttemptSlot {
        final long timestampMs;

        PickupAttemptSlot(long timestampMs) {
            this.timestampMs = timestampMs;
        }
    }

    public FulfillmentCases(CaseSupport support, Function<Repository, ShipmentRecordingRepository> shipmentRecording) {
        this.shipmentRecording = shipmentRecording;
        this.caseSupport = support;
    }

    public Shipment ship(Actor merchantOperator, String key, ScalarRequests.Ship command) {
        return caseSupport.write(merchantOperator, "CreateShipment", key, command, Shipment.class,
                tx -> caseSupport.merchant(tx, merchantOperator,
                        tx.get(TradeOrder.class, command.orderId()).merchantId(), "merchant.order.ship"),
                tx -> createOrderShipment(tx, merchantOperator, command.orderId(), command.quantities(),
                        command.carrier(), command.carrierCode(),
                        command.trackingNo(), command.pickupLocation(), command.pickupExpiresAt(), "OPS_MANUAL", ""));
    }

    /** 供应商门户账号对自己名下代发单录入单号。 */
    public Shipment dispatchShip(Actor supplierOperator, String key, ScalarRequests.DispatchShip command) {
        return caseSupport.write(supplierOperator, "SupplierPortalShip", key, command, Shipment.class,
                tx -> {
                    var dispatch = tx.get(FulfillmentDispatch.class, command.dispatchId());
                    caseSupport.supplier(tx, supplierOperator, dispatch.supplierId());
                },
                tx -> {
                    var dispatch = tx.get(FulfillmentDispatch.class, command.dispatchId());
                    require(command.quantities() != null && !command.quantities().isEmpty(), "EMPTY_SHIPMENT");
                    for (String lineId : command.quantities().keySet())
                        dispatch.line(lineId);
                    var order = tx.get(TradeOrder.class, dispatch.orderId());
                    require(order.delivery().method() == DeliveryMethod.SHIP, "DROPSHIP_PICKUP_NOT_SUPPORTED");
                    return createOrderShipment(tx, supplierOperator, dispatch.orderId(), command.quantities(),
                            command.carrier(), command.carrierCode(),
                            command.trackingNo(), null, null, "SUPPLIER_PORTAL", "");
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
        byte[] candidateHash = caseSupport.security.hash(rawApiKey.strip()).getBytes(StandardCharsets.UTF_8);
        return caseSupport.uow.readOnly(tx -> authenticatedSupplier(tx, trimmedId, candidateHash).id());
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
        return caseSupport.authorizedReplay(tx, prior, receipt, Shipment.class,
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
    public Shipment supplierApiShip(String supplierId, String rawApiKey, ScalarRequests.SupplierApiShip command) {
        if (supplierId == null || supplierId.isBlank() || rawApiKey == null || rawApiKey.isBlank()) {
            throw new BusinessException("UNAUTHORIZED");
        }
        Checks.text(command.dispatchId(), "DISPATCH_ID", 80);
        String extNo = Checks.text(command.externalShipmentNo(), "EXTERNAL_SHIPMENT_NO", 100);
        String fingerprint = caseSupport.security.hash(caseSupport.codec.encode(command));
        String normalizedId = supplierId.strip();
        byte[] candidateHash = caseSupport.security.hash(rawApiKey.strip()).getBytes(StandardCharsets.UTF_8);
        String receiptId = caseSupport.security.hash("SUPPLIER_API\n" + normalizedId + "\n" + extNo);
        var receipt = new CaseSupport.ReceiptIdentity(receiptId, fingerprint);
        boolean[] authorized = {false};
        try {
            return caseSupport.uow.transact(tx -> {
                authorized[0] = false;
                var supplier = authenticatedSupplier(tx, normalizedId, candidateHash);
                authorized[0] = true;
                var prior = tx.find(CommandReceipt.class, receiptId);
                if (prior.isPresent())
                    return replayShipment(tx, supplier, prior.get(), receipt, command.dispatchId());
                var dispatch = ownedDispatch(tx, supplier, command.dispatchId());
                require(command.quantities() != null && !command.quantities().isEmpty(), "EMPTY_SHIPMENT");
                for (String lineId : command.quantities().keySet())
                    dispatch.line(lineId);
                var order = tx.get(TradeOrder.class, dispatch.orderId());
                require(order.delivery().method() == DeliveryMethod.SHIP, "DROPSHIP_PICKUP_NOT_SUPPORTED");
                Actor apiActor = new Actor("supplier:" + supplier.id());
                var shipment = createOrderShipment(tx, apiActor, dispatch.orderId(), command.quantities(),
                        command.carrier(), command.carrierCode(), command.trackingNo(), null, null, "SUPPLIER_API",
                        extNo);
                tx.save(new CommandReceipt(receiptId, 0, apiActor.userId(), "SupplierApiShip", fingerprint,
                        Aggregate.typeCode(Shipment.class), caseSupport.codec.encode(shipment), caseSupport.now()), -1);
                tx.save(new AuditEntry(caseSupport.id("audit"), 0, apiActor.userId(), shipment.merchantId(),
                        "SupplierApiShip", Aggregate.typeCode(Shipment.class), shipment.id(),
                        caseSupport.security.hash(extNo), caseSupport.now()), -1);
                return shipment;
            });
        } catch (BusinessException ex) {
            if (authorized[0] && !ex.code().equals("IDEMPOTENCY_CONFLICT")
                    && !ex.code().equals("IDEMPOTENCY_TYPE_CONFLICT")) {
                var committed = caseSupport.uow.readOnly(tx -> tx.find(CommandReceipt.class, receiptId)
                        .map(prior -> replayShipment(tx, authenticatedSupplier(tx, normalizedId, candidateHash), prior,
                                receipt, command.dispatchId())));
                if (committed.isPresent())
                    return committed.get();
            }
            throw ex;
        }
    }

    /** 买家签收前允许运营或对应代发供应商更正一次单号，并写审计与 Outbox 事件。 */
    public Shipment correctTracking(Actor trackingOperator, String key, ScalarRequests.CorrectTracking command) {
        return caseSupport.write(trackingOperator, "CorrectShipmentTracking", key, command, Shipment.class,
                tx -> {
                    var shipment = tx.get(Shipment.class, command.shipmentId());
                    boolean ops = caseSupport.hasMerchantPermission(tx, trackingOperator, shipment.merchantId(),
                            "merchant.order.ship");
                    boolean sup = shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                            && caseSupport.isActiveSupplierMember(tx, trackingOperator, shipment.supplierId());
                    require(ops || sup, "FORBIDDEN");
                },
                tx -> {
                    Checks.text(command.reason(), "REASON", 500);
                    var old = tx.getForUpdate(Shipment.class, command.shipmentId());
                    var next = old.correctTracking(command.carrier(), command.carrierCode(), command.trackingNo());
                    tx.save(next, old.version());
                    String syncId = WechatShippingSync.idForShipment(next.id());
                    tx.findForUpdate(WechatShippingSync.class, syncId).ifPresent(existingSync -> {
                        String expressCompany = WechatShippingSync.resolveExpressCompany(
                                next.carrierCode(), next.carrier());
                        if (existingSync.expressCompany().equals(expressCompany)
                                && existingSync.trackingNo().equals(next.trackingNo()))
                            return;
                        var requeued = existingSync.updateCorrectedTracking(expressCompany, next.trackingNo(),
                                caseSupport.now());
                        tx.save(requeued, existingSync.version());
                    });
                    caseSupport.emit(tx, trackingOperator, "ShipmentTrackingCorrected", next);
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
        var recording = shipmentRecording.apply(tx);
        var order = tx.getForUpdate(TradeOrder.class, orderId);
        var next = order.ship(quantities);
        LegacyStockReview.requireFulfillmentAllowed(tx, order, stockIds(order, quantities));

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
        String dispatchId = fulfillmentMode == FulfillmentMode.SUPPLIER_DROPSHIP
                ? recording.recordSupplierShipment(order.id(), supplierId, quantities,
                        order.refundBudget().unshippedRefundedQty())
                : "";

        String id = caseSupport.id("ship");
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
            require(pickupExpiresAt != null && pickupExpiresAt.isAfter(caseSupport.now()), "INVALID_PICKUP_EXPIRY");
            hash = caseSupport.security.hash(caseSupport.security.pickupCode(id));
        }
        var shipment = new Shipment(id, 0, order.ownerId(), order.merchantId(), order.id(), method,
                quantities, Map.of(), carrier, trackingNo, pickupLocation, pickupExpiresAt, hash,
                method == DeliveryMethod.SHIP ? "SHIPPED" : "READY",
                fulfillmentMode, supplierId, dispatchId, trackingSource, carrierCode, externalShipmentNo,
                0, "", "", Map.of(), OrderShipments.settledBeforeDispatch(tx, order, quantities.keySet()));
        recording.insertShipment(shipment);
        tx.save(next, order.version());
        caseSupport.emit(tx, actor, method == DeliveryMethod.SHIP ? "GoodsShipped" : "PickupPrepared", shipment);
        return shipment;
    }

    public Shipment receive(Actor buyer, String key, ScalarRequests.Receive command) {
        return caseSupport.write(buyer, "ConfirmGoodsReceipt", key, command, Shipment.class,
                tx -> caseSupport.owner(buyer, tx.get(Shipment.class, command.shipmentId())),
                tx -> {
                    caseSupport.lockActiveUser(tx, buyer);
                    var peek = tx.get(Shipment.class, command.shipmentId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var old = tx.getForUpdate(Shipment.class, command.shipmentId());
                    if (!order.state().equals("ACTIVE") && command.cumulative() != null
                            && command.cumulative().entrySet().stream().anyMatch(entry -> entry.getValue() != null
                                    && entry.getValue() > old.received().getOrDefault(entry.getKey(), 0)))
                        throw new BusinessException("ORDER_NOT_ACTIVE");
                    var result = old.receive(command.cumulative());
                    if (result.shipment() == old)
                        return old;
                    LegacyStockReview.requireFulfillmentAllowed(tx, order, stockIds(order, result.delta()));
                    if (result.delta().entrySet().stream().anyMatch(e -> e.getValue() > 0
                            && order.refundBudget().inTransitRefundedQty().getOrDefault(e.getKey(), 0) > 0)) {
                        var shipments = OrderShipments.list(tx, order);
                        var attribution = new TreeMap<String, Integer>();
                        for (var delta : result.delta().entrySet()) {
                            if (delta.getValue() <= 0)
                                continue;
                            var history = OrderShipments.refundBalance(tx, caseSupport.codec, order, shipments,
                                    delta.getKey());
                            history.requireIdentifiable(old.id());
                            if (history.unassigned() > 0 && old.id().equals(history.soleShipmentId())) {
                                attribution.put(delta.getKey(), history.unassigned());
                                String caseId = history.possible().keySet().iterator().next();
                                var after = tx.getForUpdate(AfterSalesCase.class, caseId);
                                tx.save(after.reviewHistoricalParcel(old.id(), delta.getKey(), history.unassigned()),
                                        after.version());
                            }
                        }
                        if (!attribution.isEmpty())
                            result = old.refundInTransit(attribution).receive(command.cumulative());
                    }
                    var next = order.receiveDelta(result.delta(), old.id(), old.quantities(), old.received(),
                            result.shipment().inTransitRefunded());
                    tx.save(next, order.version());
                    tx.save(result.shipment(), old.version());
                    caseSupport.emit(tx, buyer, "GoodsReceived", result.shipment());
                    return result.shipment();
                });
    }

    public Shipment attributeHistoricalRefund(Actor operator, String key,
            ScalarRequests.AttributeHistoricalRefund command) {
        return caseSupport.write(operator, "AttributeHistoricalRefund", key, command.fingerprintFields(),
                Shipment.class, tx -> {
                    caseSupport.platform(tx, operator, "platform.aftersales.decide");
                    var shipment = tx.get(Shipment.class, command.shipmentId());
                    require(!shipment.ownerId().equals(operator.userId()) &&
                            !caseSupport.isMerchantMember(tx, operator, shipment.merchantId()),
                            "SELF_ARBITRATION_FORBIDDEN");
                }, tx -> {
                    var peek = tx.get(Shipment.class, command.shipmentId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var shipment = tx.getForUpdate(Shipment.class, peek.id());
                    var line = order.line(command.lineId());
                    int quantity = Checks.qty(command.quantity());
                    String reason = Checks.text(command.reason(), "ATTRIBUTION_REASON", 500);
                    var history = OrderShipments.refundBalance(tx, caseSupport.codec, order,
                            OrderShipments.list(tx, order), line.lineId());
                    String caseId = command.afterSalesId();
                    if (caseId == null) {
                        var eligible = history.proven().entrySet().stream()
                                .filter(entry -> entry.getValue().getOrDefault(shipment.id(), 0) >= quantity).toList();
                        require(!eligible.isEmpty(), "HISTORICAL_REFUND_QUANTITY_EXCEEDED");
                        require(eligible.size() == 1, "HISTORICAL_REFUND_CASE_REQUIRED");
                        caseId = eligible.get(0).getKey();
                    }
                    require(quantity <= history.possible().getOrDefault(caseId, Map.of()).getOrDefault(shipment.id(),
                            0),
                            "HISTORICAL_REFUND_QUANTITY_EXCEEDED");
                    var after = tx.getForUpdate(AfterSalesCase.class, caseId);
                    var refund = tx.get(com.yifulu.market.domain.payment.model.aggregate.RefundOrder.class,
                            "refund_" + caseId);
                    require(after.id().equals(refund.afterSalesId()) && refund.state().equals("SUCCEEDED")
                            && order.id().equals(refund.orderId()) && order.ownerId().equals(refund.ownerId())
                            && order.merchantId().equals(refund.merchantId()), "REFUND_FACT_MISMATCH");
                    boolean documents = quantity > history.proven().getOrDefault(caseId, Map.of())
                            .getOrDefault(shipment.id(), 0)
                            || command.refundReceiptEvidenceId() != null || command.carrierEvidenceId() != null;
                    var audit = new TreeMap<String, Object>();
                    audit.put("afterSalesId", caseId);
                    audit.put("refundId", refund.id());
                    audit.put("providerRefundNo", refund.providerRefundNo());
                    audit.put("providerRefundedAt", refund.providerRefundedAt());
                    audit.put("shipmentId", shipment.id());
                    audit.put("orderId", order.id());
                    audit.put("lineId", line.lineId());
                    audit.put("quantity", quantity);
                    audit.put("remainingUnassigned", history.unassigned() - quantity);
                    if (documents) {
                        require(command.afterSalesId() != null && command.refundReceiptEvidenceId() != null
                                && command.carrierEvidenceId() != null, "HISTORICAL_REFUND_EVIDENCE_REQUIRED");
                        var receipt = historicalEvidence(tx, operator, command.refundReceiptEvidenceId());
                        var carrier = historicalEvidence(tx, operator, command.carrierEvidenceId());
                        require(!receipt.sha256().equals(carrier.sha256()), "INVALID_ATTRIBUTION_EVIDENCE");
                        // A channel receipt can cover several parcels; a waybill can support several cases on its parcel.
                        tx.claim("historicalRefundReceipt", receipt.sha256(), caseId);
                        tx.claim("historicalRefundWaybill", carrier.sha256(), shipment.id());
                        audit.put("refundReceiptEvidenceId", receipt.id());
                        audit.put("carrierEvidenceId", carrier.id());
                        audit.put("carrier", shipment.carrier());
                        audit.put("trackingNo", shipment.trackingNo());
                    }
                    tx.save(after.reviewHistoricalParcel(shipment.id(), line.lineId(), quantity), after.version());
                    var updated = shipment.refundInTransit(Map.of(line.lineId(), quantity));
                    tx.save(updated, shipment.version());
                    caseSupport.recordReview(tx, operator, order.merchantId(), "Shipment", shipment.id(),
                            updated.version(),
                            "HISTORICAL_REFUND_ATTRIBUTED", reason, audit);
                    caseSupport.emit(tx, operator, "HistoricalShipmentRefundAttributed", updated);
                    return updated;
                });
    }

    private static Evidence historicalEvidence(ReadRepository tx, Actor reviewer, String id) {
        var evidence = tx.find(Evidence.class, id)
                .orElseThrow(() -> new BusinessException("INVALID_ATTRIBUTION_EVIDENCE"));
        require(evidence.ownerId().equals(reviewer.userId()) && evidence.purpose().equals("AFTERSALES"),
                "INVALID_ATTRIBUTION_EVIDENCE");
        return evidence;
    }

    public String pickupCode(Actor buyer, String shipmentId) {
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, buyer);
            var shipment = tx.get(Shipment.class, shipmentId);
            caseSupport.owner(buyer, shipment);
            require(shipment.method() == DeliveryMethod.PICKUP
                    && shipment.state().equals("READY")
                    && caseSupport.now().isBefore(shipment.pickupExpiresAt()), "PICKUP_CODE_UNAVAILABLE");
            var order = tx.get(TradeOrder.class, shipment.orderId());
            var delta = pickupQuantities(order, shipment);
            requirePickupAvailable(tx, order, delta);
            return pickupCodeFor(shipment, delta);
        });
    }
    public Shipment extendPickup(Actor operator, String key, ScalarRequests.ExtendPickup command) {
        return caseSupport.write(operator, "ExtendPickup", key, command, Shipment.class,
                tx -> caseSupport.merchant(tx, operator, tx.get(Shipment.class, command.shipmentId()).merchantId(),
                        "merchant.order.ship"),
                tx -> {
                    Checks.text(command.reason(), "REASON", 500);
                    var peek = tx.get(Shipment.class, command.shipmentId());
                    var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                    var shipment = tx.getForUpdate(Shipment.class, peek.id());
                    var extended = shipment.extendPickup(command.pickupExpiresAt(), caseSupport.now());
                    LegacyStockReview.requireFulfillmentAllowed(tx, order,
                            stockIds(order, shipment.outstandingPickupQuantities()));
                    tx.save(extended, shipment.version());
                    caseSupport.emit(tx, operator, "PickupExtended", extended);
                    return extended;
                });
    }

    public String verifyPickupAccessForLookup(Actor pickupOperator, String rawMerchantId) {
        String merchantId = Checks.text(rawMerchantId, "MERCHANT", 80);
        caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, pickupOperator);
            caseSupport.merchant(tx, pickupOperator, merchantId, "merchant.pickup.verify");
            return null;
        });
        return merchantId;
    }

    public String verifyPickupAccessForShipment(Actor pickupOperator, String rawShipmentId) {
        String shipmentId = Checks.text(rawShipmentId, "SHIPMENT", 80);
        return caseSupport.uow.readOnly(tx -> {
            caseSupport.user(tx, pickupOperator);
            var shipment = tx.get(Shipment.class, shipmentId);
            caseSupport.merchant(tx, pickupOperator, shipment.merchantId(), "merchant.pickup.verify");
            return shipment.merchantId();
        });
    }

    public Map<String, Object> lookupPickupByCode(Actor pickupOperator, String rawMerchantId, String rawCode) {
        String merchantId = verifyPickupAccessForLookup(pickupOperator, rawMerchantId);
        Runnable releaseSlot = reservePickupAttempt(pickupOperator.userId() + "|" + merchantId);
        boolean invalidCode = false;
        try {
            return caseSupport.uow.readOnly(tx -> {
                caseSupport.user(tx, pickupOperator);
                caseSupport.merchant(tx, pickupOperator, merchantId, "merchant.pickup.verify");
                String code = rawCode == null ? "" : rawCode.strip();
                if (!code.matches("\\d{8}")) {
                    throw new BusinessException("INVALID_PICKUP_CODE");
                }
                String targetHash = caseSupport.security.hash(code);
                Shipment matched = null;
                String cursor = null;
                do {
                    var page = tx.query(Shipment.class, new Repository.Query(null, merchantId, "READY", cursor, 100));
                    matched = findPickupByHash(tx, page, targetHash);
                    cursor = matched == null && page.size() == 100 ? page.get(page.size() - 1).id() : null;
                } while (cursor != null);
                if (matched == null) {
                    throw new BusinessException("INVALID_PICKUP_CODE");
                }
                require(matched.state().equals("READY"), "PICKUP_ALREADY_USED_OR_UNAVAILABLE");
                require(caseSupport.now().isBefore(matched.pickupExpiresAt()), "PICKUP_CODE_EXPIRED");
                var order = tx.get(TradeOrder.class, matched.orderId());
                var delta = pickupQuantities(order, matched);
                requirePickupAvailable(tx, order, delta);
                require(matchesPickupCode(matched, delta, targetHash), "INVALID_PICKUP_CODE");
                var lines = new ArrayList<Map<String, Object>>();
                for (var line : order.lines()) {
                    Integer shipmentQty = delta.get(line.lineId());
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
                boolean willCompleteOrder = order.receiveDelta(delta, matched.id(), matched.quantities(),
                        matched.received(), matched.inTransitRefunded()).state().equals("COMPLETED");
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

    public Shipment pickup(Actor pickupOperator, String key, ScalarRequests.Pickup command) {
        if (command == null) {
            throw new IllegalArgumentException("Missing pickup payload");
        }
        String merchantId = verifyPickupAccessForShipment(pickupOperator, command.shipmentId());
        String normalizedCode = command.code() == null ? "" : command.code().strip();
        Runnable releaseSlot = reservePickupAttempt(pickupOperator.userId() + "|" + merchantId);
        boolean invalidCode = false;
        try {
            return caseSupport.write(pickupOperator, "VerifyPickupCode", key,
                    new ScalarRequests.Pickup(command.shipmentId(), caseSupport.security.hash(normalizedCode)),
                    Shipment.class,
                    tx -> caseSupport.merchant(tx, pickupOperator,
                            tx.get(Shipment.class, command.shipmentId()).merchantId(),
                            "merchant.pickup.verify"),
                    tx -> {
                        var peek = tx.get(Shipment.class, command.shipmentId());
                        var order = tx.getForUpdate(TradeOrder.class, peek.orderId());
                        var old = tx.getForUpdate(Shipment.class, command.shipmentId());
                        require(old.method() == DeliveryMethod.PICKUP && old.state().equals("READY"),
                                "PICKUP_ALREADY_USED_OR_UNAVAILABLE");
                        var delta = pickupQuantities(order, old);
                        requirePickupOrderState(order, delta);
                        var now = caseSupport.now();
                        require(now.isBefore(old.pickupExpiresAt()), "PICKUP_CODE_EXPIRED");
                        require(matchesPickupCode(old, delta, caseSupport.security.hash(normalizedCode)),
                                "INVALID_PICKUP_CODE");
                        LegacyStockReview.requireFulfillmentAllowed(tx, order, stockIds(order, delta));
                        Shipment next = old.handover(delta, now);
                        var completed = order.receiveDelta(delta, old.id(), old.quantities(), old.received(),
                                old.inTransitRefunded());
                        tx.save(next, old.version());
                        tx.save(completed, order.version());
                        if (!old.received().isEmpty())
                            WechatShippingSyncCases.refreshLastShipmentAfterRefund(tx, order, completed, now);
                        caseSupport.emit(tx, pickupOperator, "GoodsHandedOver", next);
                        caseSupport.emit(tx, pickupOperator, "GoodsReceived", next);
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
        long nowMs = caseSupport.now().toEpochMilli();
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
        long nowMs = caseSupport.now().toEpochMilli();
        list.removeIf(item -> nowMs - item.timestampMs >= PICKUP_WINDOW_MS);
        if (list.isEmpty()) {
            pickupFailures.remove(key);
        }
    }

    private Shipment findPickupByHash(ReadRepository tx, List<Shipment> page, String targetHash) {
        var candidates = new ArrayList<Shipment>();
        var orderIds = new HashSet<String>();
        for (var shipment : page) {
            if (shipment.method() != DeliveryMethod.PICKUP || shipment.pickupHash().isEmpty())
                continue;
            if (sameHash(shipment.pickupHash(), targetHash))
                return shipment;
            // A single-unit parcel cannot have a partial handover.
            if (shipment.received().isEmpty() && shipment.quantities().size() == 1
                    && shipment.quantities().containsValue(1))
                continue;
            candidates.add(shipment);
            orderIds.add(shipment.orderId());
        }
        var orders = tx.findAll(TradeOrder.class, orderIds);
        for (var shipment : candidates) {
            var order = orders.get(shipment.orderId());
            if (order == null)
                continue;
            var delta = pickupQuantities(order, shipment);
            if (!delta.isEmpty() && scopedPickupCode(shipment, delta) && matchesPickupCode(shipment, delta, targetHash))
                return shipment;
        }
        return null;
    }

    private static Set<String> stockIds(TradeOrder order, Map<String, Integer> delta) {
        var stocks = new TreeSet<String>();
        delta.forEach((line, count) -> {
            if (count > 0)
                stocks.add(order.line(line).stockId());
        });
        return stocks;
    }

    private static Map<String, Integer> pickupQuantities(TradeOrder order, Shipment shipment) {
        var delta = shipment.outstandingPickupQuantities();
        delta.replaceAll((line, remaining) -> order.receivableQuantity(line, shipment.id(), remaining));
        delta.values().removeIf(count -> count == 0);
        return delta;
    }

    private static void requirePickupOrderState(TradeOrder order, Map<String, Integer> delta) {
        require(order.refundBudget().held() == 0, "AFTERSALES_BLOCKS_HANDOVER");
        require(order.state().equals("ACTIVE"), "ORDER_NOT_ACTIVE");
        require(!delta.isEmpty(), "OVER_RECEIPT");
    }

    private static void requirePickupAvailable(ReadRepository tx, TradeOrder order, Map<String, Integer> delta) {
        requirePickupOrderState(order, delta);
        require(!LegacyStockReview.legacyFulfillmentReviewRequired(tx, order, stockIds(order, delta)),
                "LEGACY_FULFILLMENT_REVIEW_REQUIRED");
    }

    private static boolean scopedPickupCode(Shipment shipment, Map<String, Integer> delta) {
        return !shipment.received().isEmpty() || !delta.equals(shipment.quantities());
    }

    // Existing whole-parcel codes retain their original seed. A partial code authorizes the specific
    // handover shown at lookup, even if attribution releases more goods before the operator confirms.
    private String pickupCodeFor(Shipment shipment, Map<String, Integer> delta) {
        String seed = shipment.id();
        if (scopedPickupCode(shipment, delta))
            seed += "\n" + caseSupport.codec.encode(List.of(new TreeMap<>(shipment.received()), new TreeMap<>(delta)));
        return caseSupport.security.pickupCode(seed);
    }

    private boolean matchesPickupCode(Shipment shipment, Map<String, Integer> delta, String hash) {
        String expected = scopedPickupCode(shipment, delta)
                ? caseSupport.security.hash(pickupCodeFor(shipment, delta))
                : shipment.pickupHash();
        return sameHash(expected, hash);
    }

    private static boolean sameHash(String left, String right) {
        return MessageDigest.isEqual(left.getBytes(StandardCharsets.UTF_8), right.getBytes(StandardCharsets.UTF_8));
    }
}
