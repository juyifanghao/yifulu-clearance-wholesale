package com.yifulu.market.cases;

import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.operations.model.valobj.EvidencePurpose;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.aftersales.model.valobj.AfterSalesErrorCode;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.operations.model.valobj.OperationsErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.api.dto.ScalarRequests;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.aftersales.model.valobj.TransitRefundBalance;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRecordingRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.operations.model.aggregate.Evidence;
import com.yifulu.market.domain.payment.model.aggregate.RefundOrder;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.shared.model.valobj.FulfillmentMode;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Function;
import static com.yifulu.market.types.BusinessException.require;

/** 发货、自提、收货、供应商门户/API回传发货与单号更正；禁止跨履约主体混装同一包裹。 */
public final class FulfillmentCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final EventJournal eventJournal;
    private final CaseRuntime runtime;
    private final Function<Repository, ShipmentRecordingRepository> shipmentRecording;
    private final SupplierDropshipFlow supplierDropshipFlow;
    private final PickupHandoverFlow pickupHandoverFlow;

    public FulfillmentCases(
            CaseSupport support, Function<Repository, ShipmentRecordingRepository> shipmentRecording) {
        this(support, support, support, support, shipmentRecording);
    }

    public FulfillmentCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            EventJournal eventJournal,
            CaseRuntime runtime,
            Function<Repository, ShipmentRecordingRepository> shipmentRecording) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.eventJournal = Objects.requireNonNull(eventJournal, "eventJournal");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
        this.shipmentRecording = Objects.requireNonNull(shipmentRecording, "shipmentRecording");
        this.supplierDropshipFlow = new SupplierDropshipFlow(this.commandKernel, this.authorization, this.runtime);
        this.pickupHandoverFlow = new PickupHandoverFlow(
                this.commandKernel, this.authorization, this.eventJournal, this.runtime);
    }

    public Shipment ship(Actor merchantOperator, String key, ScalarRequests.Ship command) {
        return commandKernel.write(merchantOperator, CommandId.SHIPMENT_CREATE, key, command, Shipment.class,
                tx -> authorization.merchant(tx, merchantOperator,
                        tx.get(TradeOrder.class, command.orderId()).merchantId(),
                        PermissionCatalog.MERCHANT_ORDER_SHIP),
                tx -> createOrderShipment(tx, merchantOperator, command.orderId(), command.quantities(),
                        command.carrier(), command.carrierCode(),
                        command.trackingNo(), command.pickupLocation(), command.pickupExpiresAt(), "OPS_MANUAL", ""));
    }

    /** 供应商门户账号对自己名下代发单录入单号。 */
    public Shipment dispatchShip(Actor supplierOperator, String key, ScalarRequests.DispatchShip command) {
        return supplierDropshipFlow.dispatchShip(supplierOperator, key, command, this);
    }

    public String authenticateSupplierApi(String rawSupplierId, String rawApiKey) {
        return supplierDropshipFlow.authenticateSupplierApi(rawSupplierId, rawApiKey);
    }

    /**
     * 供应商外部 ERP / 打单系统通过 API 密钥回传物流单号。
     * 按 (supplierId, externalShipmentNo) 幂等；不依赖人员登录态。
     */
    public Shipment supplierApiShip(String supplierId, String rawApiKey, ScalarRequests.SupplierApiShip command) {
        return supplierDropshipFlow.supplierApiShip(supplierId, rawApiKey, command, this);
    }

    /** 买家签收前允许运营或对应代发供应商更正一次单号，并写审计与 Outbox 事件。 */
    public Shipment correctTracking(Actor trackingOperator, String key, ScalarRequests.CorrectTracking command) {
        return commandKernel.write(trackingOperator, CommandId.SHIPMENT_CORRECT_TRACKING, key, command, Shipment.class,
                tx -> {
                    Shipment shipment = tx.get(Shipment.class, command.shipmentId());
                    boolean hasMerchantShipPermission = authorization.hasMerchantPermission(tx, trackingOperator,
                            shipment.merchantId(), PermissionCatalog.MERCHANT_ORDER_SHIP);
                    boolean isAssignedDropshipMember = shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                            && authorization.isActiveSupplierMember(tx, trackingOperator, shipment.supplierId());
                    require(hasMerchantShipPermission || isAssignedDropshipMember, CommonErrorCode.FORBIDDEN);
                },
                tx -> {
                    Checks.text(command.reason(), "REASON", 500);
                    Shipment currentShipment = tx.getForUpdate(Shipment.class, command.shipmentId());
                    Shipment correctedShipment = currentShipment.correctTracking(
                            command.carrier(), command.carrierCode(), command.trackingNo());
                    tx.save(correctedShipment, currentShipment.version());
                    String syncId = WechatShippingSync.idForShipment(correctedShipment.id());
                    tx.findForUpdate(WechatShippingSync.class, syncId).ifPresent(existingSync -> {
                        String expressCompany = WechatShippingSync.resolveExpressCompany(
                                correctedShipment.carrierCode(), correctedShipment.carrier());
                        if (existingSync.expressCompany().equals(expressCompany)
                                && existingSync.trackingNo().equals(correctedShipment.trackingNo()))
                            return;
                        WechatShippingSync requeued = existingSync.updateCorrectedTracking(
                                expressCompany, correctedShipment.trackingNo(), runtime.now());
                        tx.save(requeued, existingSync.version());
                    });
                    eventJournal.emit(tx, trackingOperator, OutboxEventType.SHIPMENT_TRACKING_CORRECTED,
                            correctedShipment);
                    return correctedShipment;
                });
    }

    private record FulfillmentOwner(FulfillmentMode mode, String supplierId) {}

    private record ShipmentDeliveryDetails(
            String carrier,
            String carrierCode,
            String trackingNo,
            String pickupLocation,
            String pickupCodeHash) {}

    private record ClaimedSupportingEvidence(String refundReceiptEvidenceId, String carrierEvidenceId) {}

    Shipment createOrderShipment(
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
        require(quantities != null && !quantities.isEmpty(), SharedDomainErrorCode.EMPTY_SHIPMENT);
        ShipmentRecordingRepository recording = shipmentRecording.apply(tx);
        TradeOrder order = tx.getForUpdate(TradeOrder.class, orderId);
        TradeOrder shippedOrder = order.ship(quantities);
        LegacyStockReview.requireFulfillmentAllowed(tx, order, stockIds(order, quantities));

        FulfillmentOwner owner = resolveUniformFulfillmentOwner(order, quantities.keySet());
        String dispatchId = owner.mode() == FulfillmentMode.SUPPLIER_DROPSHIP
                ? recording.recordSupplierShipment(order.id(), owner.supplierId(), quantities,
                        order.refundBudget().unshippedRefundedQty())
                : "";

        String shipmentId = runtime.id("ship");
        DeliveryMethod method = order.delivery().method();
        ShipmentDeliveryDetails details = resolveShipmentDeliveryDetails(
                order, owner.mode(), shipmentId, rawCarrier, rawCarrierCode, rawTrackingNo, rawPickupLocation,
                pickupExpiresAt);
        // 3. 落库包裹/自提单快照并推进订单已发统计
        ShipmentState initialState = method == DeliveryMethod.SHIP ? ShipmentState.SHIPPED : ShipmentState.READY;
        Shipment shipment = new Shipment(shipmentId, 0, order.ownerId(), order.merchantId(), order.id(), method,
                quantities, Map.of(), details.carrier(), details.trackingNo(), details.pickupLocation(),
                pickupExpiresAt, details.pickupCodeHash(), initialState.name(),
                owner.mode(), owner.supplierId(), dispatchId, trackingSource, details.carrierCode(),
                externalShipmentNo, 0, "", "", Map.of(),
                OrderShipments.settledBeforeDispatch(tx, order, quantities.keySet()));
        recording.insertShipment(shipment);
        tx.save(shippedOrder, order.version());
        eventJournal.emit(tx, actor,
                method == DeliveryMethod.SHIP ? OutboxEventType.GOODS_SHIPPED : OutboxEventType.PICKUP_PREPARED,
                shipment);
        return shipment;
    }

    private static FulfillmentOwner resolveUniformFulfillmentOwner(TradeOrder order, Set<String> lineIds) {
        // 校验同一包裹不可混装不同履约主体（公司仓与供应商，或供应商A与供应商B）
        FulfillmentMode fulfillmentMode = null;
        String supplierId = null;
        for (String lineId : lineIds) {
            OrderLine line = order.line(lineId);
            if (fulfillmentMode == null) {
                fulfillmentMode = line.fulfillmentMode();
                supplierId = line.supplierId();
            } else {
                require(fulfillmentMode == line.fulfillmentMode() && supplierId.equals(line.supplierId()),
                        FulfillmentErrorCode.MIXED_FULFILLMENT_OWNER_IN_SHIPMENT);
            }
        }
        return new FulfillmentOwner(fulfillmentMode, supplierId);
    }

    private ShipmentDeliveryDetails resolveShipmentDeliveryDetails(
            TradeOrder order,
            FulfillmentMode fulfillmentMode,
            String shipmentId,
            String rawCarrier,
            String rawCarrierCode,
            String rawTrackingNo,
            String rawPickupLocation,
            Instant pickupExpiresAt) {
        String carrierCode = rawCarrierCode == null ? "" : rawCarrierCode.strip();
        if (order.delivery().method() == DeliveryMethod.SHIP) {
            String carrier = Checks.text(rawCarrier, "CARRIER", 80);
            String trackingNo = Checks.text(rawTrackingNo, "TRACKING", 100);
            if (carrierCode.isEmpty())
                carrierCode = Shipment.inferCarrierCode(carrier);
            return new ShipmentDeliveryDetails(carrier, carrierCode, trackingNo, rawPickupLocation, "");
        }
        require(fulfillmentMode != FulfillmentMode.SUPPLIER_DROPSHIP,
                SharedDomainErrorCode.DROPSHIP_PICKUP_NOT_SUPPORTED);
        String requestedLocation = rawPickupLocation == null ? "" : rawPickupLocation.strip();
        boolean useSnapped = requestedLocation.isEmpty()
                || (requestedLocation.equals("默认仓 · 自提区") && !order.delivery().pickupPointId().isBlank());
        String pickupLocation;
        if (useSnapped) {
            String snapped = !order.delivery().pickupPointName().isBlank()
                    ? order.delivery().pickupPointName() + " · " + order.delivery().address()
                    : order.delivery().address();
            pickupLocation = Checks.text(snapped, "PICKUP_LOCATION", 500);
        } else {
            pickupLocation = Checks.text(requestedLocation, "PICKUP_LOCATION", 500);
        }
        require(pickupExpiresAt != null && pickupExpiresAt.isAfter(runtime.now()),
                FulfillmentErrorCode.INVALID_PICKUP_EXPIRY);
        String pickupCodeHash = runtime.security().hash(runtime.security().pickupCode(shipmentId));
        return new ShipmentDeliveryDetails(rawCarrier, carrierCode, rawTrackingNo, pickupLocation, pickupCodeHash);
    }

    public Shipment receive(Actor buyer, String key, ScalarRequests.Receive command) {
        return commandKernel.write(buyer, CommandId.SHIPMENT_RECEIVE, key, command, Shipment.class,
                tx -> authorization.owner(buyer, tx.get(Shipment.class, command.shipmentId())),
                tx -> {
                    authorization.lockActiveUser(tx, buyer);
                    require(command.cumulative() != null && !command.cumulative().isEmpty(),
                            FulfillmentErrorCode.EMPTY_RECEIPT);
                    Shipment shipmentPeek = tx.get(Shipment.class, command.shipmentId());
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, shipmentPeek.orderId());
                    Shipment currentShipment = tx.getForUpdate(Shipment.class, command.shipmentId());
                    if (order.stateEnum() != TradeOrderState.ACTIVE
                            && command.cumulative().entrySet().stream().anyMatch(entry -> entry.getKey() != null
                                    && entry.getValue() != null
                                    && entry.getValue() > currentShipment.received().getOrDefault(entry.getKey(), 0)))
                        throw new BusinessException(TradeErrorCode.ORDER_NOT_ACTIVE);
                    Shipment.Receipt receiptResult = currentShipment.receive(command.cumulative());
                    if (receiptResult.shipment() == currentShipment)
                        return currentShipment;
                    LegacyStockReview.requireFulfillmentAllowed(tx, order, stockIds(order, receiptResult.delta()));
                    if (receiptResult.delta().entrySet().stream().anyMatch(entry -> entry.getValue() > 0
                            && order.refundBudget().inTransitRefundedQty().getOrDefault(entry.getKey(), 0) > 0)) {
                        var shipments = OrderShipments.list(tx, order);
                        var attribution = new TreeMap<String, Integer>();
                        for (var delta : receiptResult.delta().entrySet()) {
                            if (delta.getValue() <= 0)
                                continue;
                            var history = OrderShipments.refundBalance(tx, runtime.codec(), order, shipments,
                                    delta.getKey());
                            history.requireIdentifiable(currentShipment.id());
                            if (history.unassigned() > 0 && currentShipment.id().equals(history.soleShipmentId())) {
                                attribution.put(delta.getKey(), history.unassigned());
                                String caseId = history.possible().keySet().iterator().next();
                                AfterSalesCase afterSalesCase = tx.getForUpdate(AfterSalesCase.class, caseId);
                                tx.save(afterSalesCase.reviewHistoricalParcel(
                                        currentShipment.id(), delta.getKey(), history.unassigned()),
                                        afterSalesCase.version());
                            }
                        }
                        if (!attribution.isEmpty())
                            receiptResult = currentShipment.refundInTransit(attribution).receive(command.cumulative());
                    }
                    TradeOrder updatedOrder = order.receiveDelta(
                            receiptResult.delta(),
                            currentShipment.id(),
                            currentShipment.quantities(),
                            currentShipment.received(),
                            receiptResult.shipment().inTransitRefunded());
                    tx.save(updatedOrder, order.version());
                    tx.save(receiptResult.shipment(), currentShipment.version());
                    eventJournal.emit(tx, buyer, OutboxEventType.GOODS_RECEIVED, receiptResult.shipment());
                    return receiptResult.shipment();
                });
    }

    public Shipment attributeHistoricalRefund(
            Actor operator, String key, ScalarRequests.AttributeHistoricalRefund command) {
        return commandKernel.write(operator, CommandId.SHIPMENT_ATTRIBUTE_HISTORICAL_REFUND, key,
                command.fingerprintFields(),
                Shipment.class, tx -> {
                    authorization.platform(tx, operator, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE);
                    Shipment shipment = tx.get(Shipment.class, command.shipmentId());
                    require(!shipment.ownerId().equals(operator.userId())
                            && !authorization.isMerchantMember(tx, operator, shipment.merchantId()),
                            CommonErrorCode.SELF_ARBITRATION_FORBIDDEN);
                }, tx -> {
                    Shipment shipmentPeek = tx.get(Shipment.class, command.shipmentId());
                    TradeOrder order = tx.getForUpdate(TradeOrder.class, shipmentPeek.orderId());
                    Shipment shipment = tx.getForUpdate(Shipment.class, shipmentPeek.id());
                    OrderLine line = order.line(command.lineId());
                    int quantity = Checks.qty(command.quantity());
                    String reason = Checks.text(command.reason(), "ATTRIBUTION_REASON", 500);
                    var history = OrderShipments.refundBalance(tx, runtime.codec(), order,
                            OrderShipments.list(tx, order), line.lineId());
                    String caseId = resolveHistoricalRefundCaseId(command, history, shipment.id(), quantity);
                    AfterSalesCase afterSalesCase = tx.getForUpdate(AfterSalesCase.class, caseId);
                    RefundOrder refund = requireMatchingSucceededRefund(tx, order, afterSalesCase);
                    boolean requiresSupportingDocuments = quantity > history.proven().getOrDefault(caseId, Map.of())
                            .getOrDefault(shipment.id(), 0)
                            || command.refundReceiptEvidenceId() != null || command.carrierEvidenceId() != null;
                    ClaimedSupportingEvidence claimed = requiresSupportingDocuments
                            ? claimHistoricalAttributionEvidence(tx, operator, command, caseId, shipment.id())
                            : null;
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
                    if (claimed != null) {
                        audit.put("refundReceiptEvidenceId", claimed.refundReceiptEvidenceId());
                        audit.put("carrierEvidenceId", claimed.carrierEvidenceId());
                        audit.put("carrier", shipment.carrier());
                        audit.put("trackingNo", shipment.trackingNo());
                    }
                    tx.save(afterSalesCase.reviewHistoricalParcel(shipment.id(), line.lineId(), quantity),
                            afterSalesCase.version());
                    Shipment updatedShipment = shipment.refundInTransit(Map.of(line.lineId(), quantity));
                    tx.save(updatedShipment, shipment.version());
                    eventJournal.recordReview(tx, operator, order.merchantId(), "Shipment", shipment.id(),
                            updatedShipment.version(),
                            "HISTORICAL_REFUND_ATTRIBUTED", reason, audit);
                    eventJournal.emit(tx, operator, OutboxEventType.HISTORICAL_SHIPMENT_REFUND_ATTRIBUTED,
                            updatedShipment);
                    return updatedShipment;
                });
    }

    private static String resolveHistoricalRefundCaseId(
            ScalarRequests.AttributeHistoricalRefund command,
            TransitRefundBalance history,
            String shipmentId,
            int quantity) {
        String caseId = command.afterSalesId();
        if (caseId == null) {
            var eligible = history.proven().entrySet().stream()
                    .filter(entry -> entry.getValue().getOrDefault(shipmentId, 0) >= quantity).toList();
            require(!eligible.isEmpty(), TradeErrorCode.HISTORICAL_REFUND_QUANTITY_EXCEEDED);
            require(eligible.size() == 1, AfterSalesErrorCode.HISTORICAL_REFUND_CASE_REQUIRED);
            caseId = eligible.get(0).getKey();
        }
        require(quantity <= history.possible().getOrDefault(caseId, Map.of()).getOrDefault(shipmentId, 0),
                TradeErrorCode.HISTORICAL_REFUND_QUANTITY_EXCEEDED);
        return caseId;
    }

    private static RefundOrder requireMatchingSucceededRefund(
            ReadRepository tx, TradeOrder order, AfterSalesCase afterSalesCase) {
        RefundOrder refund = tx.get(RefundOrder.class, "refund_" + afterSalesCase.id());
        require(afterSalesCase.id().equals(refund.afterSalesId()) && refund.isSucceeded()
                && order.id().equals(refund.orderId()) && order.ownerId().equals(refund.ownerId())
                && order.merchantId().equals(refund.merchantId()), PaymentErrorCode.REFUND_FACT_MISMATCH);
        return refund;
    }

    private static ClaimedSupportingEvidence claimHistoricalAttributionEvidence(
            Repository tx,
            Actor operator,
            ScalarRequests.AttributeHistoricalRefund command,
            String caseId,
            String shipmentId) {
        require(command.afterSalesId() != null && command.refundReceiptEvidenceId() != null
                && command.carrierEvidenceId() != null,
                AfterSalesErrorCode.HISTORICAL_REFUND_EVIDENCE_REQUIRED);
        Evidence receiptEvidence = historicalEvidence(tx, operator, command.refundReceiptEvidenceId());
        Evidence carrierEvidence = historicalEvidence(tx, operator, command.carrierEvidenceId());
        require(!receiptEvidence.sha256().equals(carrierEvidence.sha256()),
                OperationsErrorCode.INVALID_ATTRIBUTION_EVIDENCE);
        // A channel receipt can cover several parcels; a waybill can support several cases on its parcel.
        tx.claim("historicalRefundReceipt", receiptEvidence.sha256(), caseId);
        tx.claim("historicalRefundWaybill", carrierEvidence.sha256(), shipmentId);
        return new ClaimedSupportingEvidence(receiptEvidence.id(), carrierEvidence.id());
    }

    public String pickupCode(Actor buyer, String shipmentId) {
        return pickupHandoverFlow.pickupCode(buyer, shipmentId);
    }

    public Shipment extendPickup(Actor operator, String key, ScalarRequests.ExtendPickup command) {
        return pickupHandoverFlow.extendPickup(operator, key, command);
    }

    public String verifyPickupAccessForLookup(Actor pickupOperator, String rawMerchantId) {
        return pickupHandoverFlow.verifyPickupAccessForLookup(pickupOperator, rawMerchantId);
    }

    public String verifyPickupAccessForShipment(Actor pickupOperator, String rawShipmentId) {
        return pickupHandoverFlow.verifyPickupAccessForShipment(pickupOperator, rawShipmentId);
    }

    public record PickupLookupLineView(
            String lineId,
            String title,
            int shipmentQty,
            int orderedQty,
            int receivedQty) {}

    public record PickupLookupView(
            String shipmentId,
            String orderId,
            String merchantId,
            String receiver,
            String phone,
            String pickupLocation,
            Instant pickupExpiresAt,
            List<PickupLookupLineView> lines,
            boolean willCompleteOrder) {}

    public PickupLookupView lookupPickupByCode(Actor pickupOperator, String rawMerchantId, String rawCode) {
        return pickupHandoverFlow.lookupPickupByCode(pickupOperator, rawMerchantId, rawCode);
    }

    public Shipment pickup(Actor pickupOperator, String key, ScalarRequests.Pickup command) {
        return pickupHandoverFlow.pickup(pickupOperator, key, command);
    }

    static Set<String> stockIds(TradeOrder order, Map<String, Integer> delta) {
        var stocks = new TreeSet<String>();
        if (delta == null)
            return stocks;
        delta.forEach((line, count) -> {
            if (count != null && count > 0)
                stocks.add(order.line(line).stockId());
        });
        return stocks;
    }

    private static Evidence historicalEvidence(ReadRepository tx, Actor reviewer, String id) {
        var evidence = tx.find(Evidence.class, id)
                .orElseThrow(() -> new BusinessException(OperationsErrorCode.INVALID_ATTRIBUTION_EVIDENCE));
        require(evidence.ownerId().equals(reviewer.userId()) && evidence.purposeEnum() == EvidencePurpose.AFTERSALES,
                OperationsErrorCode.INVALID_ATTRIBUTION_EVIDENCE);
        return evidence;
    }
}
