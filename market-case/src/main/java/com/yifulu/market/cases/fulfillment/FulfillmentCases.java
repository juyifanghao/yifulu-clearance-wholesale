package com.yifulu.market.cases.fulfillment;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.EventJournal;
import com.yifulu.market.cases.shared.IdempotentCommand;
import com.yifulu.market.cases.shared.RetryOnDeadlock;
import com.yifulu.market.api.dto.fulfillment.AttributeHistoricalRefundRequestDTO;
import com.yifulu.market.api.dto.fulfillment.CorrectTrackingRequestDTO;
import com.yifulu.market.api.dto.fulfillment.DispatchShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ExtendPickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.PickupRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ReceiveRequestDTO;
import com.yifulu.market.api.dto.fulfillment.ShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.SupplierApiShipRequestDTO;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.operations.model.valobj.OutboxEventType;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRecordingRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.model.aggregate.WechatShippingSync;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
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
import java.util.function.Function;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 发货、自提、收货、供应商门户/API回传发货与单号更正；禁止跨履约主体混装同一包裹。 */
@Service
public class FulfillmentCases {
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

    @Autowired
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "CreateShipment")
    public Shipment ship(Actor merchantOperator, String key, ShipRequestDTO command) {
        return commandKernel.write(merchantOperator, CommandId.SHIPMENT_CREATE, key, command, Shipment.class,
                tx -> authorization.merchant(tx, merchantOperator,
                        tx.get(TradeOrder.class, command.orderId()).merchantId(),
                        PermissionCatalog.MERCHANT_ORDER_SHIP),
                tx -> createOrderShipment(tx, merchantOperator, command.orderId(), command.quantities(),
                        command.carrier(), command.carrierCode(),
                        command.trackingNo(), command.pickupLocation(), command.pickupExpiresAt(), "OPS_MANUAL", ""));
    }

    /** 供应商门户账号对自己名下代发单录入单号。 */
    @RetryOnDeadlock
    @IdempotentCommand(command = "SupplierPortalShip")
    public Shipment dispatchShip(Actor supplierOperator, String key, DispatchShipRequestDTO command) {
        return supplierDropshipFlow.dispatchShip(supplierOperator, key, command, this);
    }

    public String authenticateSupplierApi(String rawSupplierId, String rawApiKey) {
        return supplierDropshipFlow.authenticateSupplierApi(rawSupplierId, rawApiKey);
    }

    /**
     * 供应商外部 ERP / 打单系统通过 API 密钥回传物流单号。
     * 按 (supplierId, externalShipmentNo) 幂等；不依赖人员登录态。
     */
    public Shipment supplierApiShip(String supplierId, String rawApiKey, SupplierApiShipRequestDTO command) {
        return supplierDropshipFlow.supplierApiShip(supplierId, rawApiKey, command, this);
    }

    /** 买家签收前允许运营或对应代发供应商更正一次单号，并写审计与 Outbox 事件。 */
    @RetryOnDeadlock
    @IdempotentCommand(command = "CorrectShipmentTracking")
    public Shipment correctTracking(Actor trackingOperator, String key, CorrectTrackingRequestDTO command) {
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
            String pickupCode,
            String pickupCodeHash) {}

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

        FulfillmentOwner owner = resolveUniformFulfillmentOwner(order, quantities.keySet());
        String dispatchId = owner.mode() == FulfillmentMode.SUPPLIER_DROPSHIP
                ? recording.recordSupplierShipment(order.id(), owner.supplierId(), quantities,
                        order.refundBudget().unshippedRefundedQty())
                : "";

        String shipmentId = runtime.id("ship");
        DeliveryMethod method = order.delivery().method();
        ShipmentDeliveryDetails details = resolveShipmentDeliveryDetails(
                tx, order, owner.mode(), rawCarrier, rawCarrierCode, rawTrackingNo, rawPickupLocation,
                pickupExpiresAt);
        // 3. 落库包裹/自提单快照并推进订单已发统计
        ShipmentState initialState = method == DeliveryMethod.SHIP ? ShipmentState.SHIPPED : ShipmentState.READY;
        Shipment shipment = new Shipment(shipmentId, 0, order.ownerId(), order.merchantId(), order.id(), method,
                quantities, Map.of(), details.carrier(), details.trackingNo(), details.pickupLocation(),
                pickupExpiresAt, details.pickupCodeHash(), initialState.name(),
                owner.mode(), owner.supplierId(), dispatchId, trackingSource, details.carrierCode(),
                externalShipmentNo, 0, "", "", Map.of(), Set.of(), runtime.now(), details.pickupCode());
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
            Repository tx,
            TradeOrder order,
            FulfillmentMode fulfillmentMode,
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
            return new ShipmentDeliveryDetails(carrier, carrierCode, trackingNo, rawPickupLocation, "", "");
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
        PickupHandoverFlow.GeneratedPickupCode generated = PickupHandoverFlow.allocateUniquePickupCode(
                tx, runtime.security(), order.merchantId());
        return new ShipmentDeliveryDetails(
                rawCarrier, carrierCode, rawTrackingNo, pickupLocation, generated.code(), generated.hash());
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ConfirmGoodsReceipt")
    public Shipment receive(Actor buyer, String key, ReceiveRequestDTO command) {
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
                    return applyExpressReceipt(tx, eventJournal, buyer, order, currentShipment, command.cumulative());
                });
    }

    /** 已退役的历史多包裹在途退款归属命令：保留独立仲裁鉴权与入参校验，业务层一律明确拒绝。 */
    @RetryOnDeadlock
    @IdempotentCommand(command = "AttributeHistoricalRefund")
    public Shipment attributeHistoricalRefund(
            Actor operator, String key, AttributeHistoricalRefundRequestDTO command) {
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
                    order.line(command.lineId());
                    Checks.qty(command.quantity());
                    Checks.text(command.reason(), "ATTRIBUTION_REASON", 500);
                    throw new BusinessException(TradeErrorCode.HISTORICAL_REFUND_QUANTITY_EXCEEDED);
                });
    }

    public String pickupCode(Actor buyer, String shipmentId) {
        return pickupHandoverFlow.pickupCode(buyer, shipmentId);
    }

    @RetryOnDeadlock
    @IdempotentCommand(command = "ExtendPickup")
    public Shipment extendPickup(Actor operator, String key, ExtendPickupRequestDTO command) {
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

    @RetryOnDeadlock
    @IdempotentCommand(command = "VerifyPickupCode", validateKey = false)
    public Shipment pickup(Actor pickupOperator, String key, PickupRequestDTO command) {
        return pickupHandoverFlow.pickup(pickupOperator, key, command);
    }

    /** 快递包裹签收落账共享逻辑（供买家手动签收与超时自动确认收货共用，保证订单完成推进口径一致）。 */
    public static Shipment applyExpressReceipt(
            Repository tx,
            EventJournal eventJournal,
            Actor actor,
            TradeOrder order,
            Shipment currentShipment,
            Map<String, Integer> cumulative) {
        Shipment.Receipt receiptResult = currentShipment.receive(cumulative);
        if (receiptResult.shipment() == currentShipment) {
            return currentShipment;
        }
        TradeOrder updatedOrder = order.receiveDelta(
                receiptResult.delta(),
                currentShipment.id(),
                currentShipment.quantities(),
                currentShipment.received(),
                receiptResult.shipment().inTransitRefunded());
        tx.save(updatedOrder, order.version());
        tx.save(receiptResult.shipment(), currentShipment.version());
        eventJournal.emit(tx, actor, OutboxEventType.GOODS_RECEIVED, receiptResult.shipment());
        return receiptResult.shipment();
    }
}
