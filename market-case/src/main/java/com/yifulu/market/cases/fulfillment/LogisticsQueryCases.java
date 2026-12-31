package com.yifulu.market.cases.fulfillment;
import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.cases.shared.CommandExecutionOutcome;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.api.dto.fulfillment.WaybillIssueRequestDTO;
import com.yifulu.market.domain.trade.model.valobj.TradeOrderState;
import com.yifulu.market.domain.trade.model.valobj.OrderPaymentState;
import com.yifulu.market.domain.fulfillment.model.valobj.ShipmentState;
import com.yifulu.market.domain.identity.service.PermissionCatalog;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.payment.model.valobj.PaymentErrorCode;
import com.yifulu.market.domain.trade.model.valobj.TradeErrorCode;
import com.yifulu.market.types.CommonErrorCode;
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
import com.yifulu.market.domain.trade.model.entity.OrderLine;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import static com.yifulu.market.types.BusinessException.require;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** 物流轨迹查询与电子面单取号用例（统一鉴权与 fail-closed 转发）。 */
@Service
public class LogisticsQueryCases {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final CaseRuntime runtime;
    private final LogisticsTrackingPort tracking;
    private final WaybillPort waybill;

    public LogisticsQueryCases(CaseSupport support, LogisticsTrackingPort tracking, WaybillPort waybill) {
        this(support, support, support, tracking, waybill);
    }

    @Autowired
    public LogisticsQueryCases(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            CaseRuntime runtime,
            LogisticsTrackingPort tracking,
            WaybillPort waybill) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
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
        var input = runtime.uow().readOnly(tx -> {
            authorization.user(tx, trackingViewer);
            var shipment = tx.get(Shipment.class, Checks.text(shipmentId, "SHIPMENT", 80));
            boolean allowed = shipment.ownerId().equals(trackingViewer.userId())
                    || authorization.hasMerchantAny(tx, trackingViewer, shipment.merchantId(),
                            Set.of(PermissionCatalog.MERCHANT_ORDER_READ, PermissionCatalog.MERCHANT_ORDER_SHIP,
                                    PermissionCatalog.MERCHANT_PICKUP_VERIFY,
                                    PermissionCatalog.MERCHANT_AFTERSALES_READ))
                    || (shipment.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                            && !shipment.supplierId().isEmpty()
                            && authorization.isActiveSupplierMember(tx, trackingViewer, shipment.supplierId()))
                    || authorization.hasPlatformAny(tx, trackingViewer,
                            Set.of(PermissionCatalog.PLATFORM_ORDER_READ, PermissionCatalog.PLATFORM_AFTERSALES_DECIDE,
                                    PermissionCatalog.PLATFORM_PAYMENT_VERIFY));
            require(allowed, CommonErrorCode.NOT_FOUND);
            require(shipment.method() == DeliveryMethod.SHIP, FulfillmentErrorCode.PICKUP_HAS_NO_TRACKING);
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
                    shipment.shippedAt() != null ? shipment.shippedAt() : order.createdAt(),
                    shipment.stateEnum() == ShipmentState.RECEIVED);
        });
        require(trackingConfigured(), FulfillmentErrorCode.LOGISTICS_TRACKING_NOT_CONFIGURED);
        return tracking.queryShipment(
                input.carrier(),
                input.trackingNo(),
                input.phoneTail(),
                input.receiverAddress(),
                input.shippedAt(),
                input.received());
    }

    public WaybillPort.WaybillResult issueWaybill(Actor fulfillmentOperator, WaybillIssueRequestDTO command) {
        return issueWaybill(fulfillmentOperator, null, command);
    }

    private record WaybillReservation(String reference, WaybillPort.WaybillRequest request,
            WaybillPort.WaybillResult replay) {}

    private record WaybillContext(WaybillPort.WaybillRequest request, TradeOrder order, FulfillmentDispatch dispatch) {
        boolean handles(OrderLine line) {
            if (dispatch == null)
                return line.fulfillmentMode() == FulfillmentMode.COMPANY_WAREHOUSE;
            return line.fulfillmentMode() == FulfillmentMode.SUPPLIER_DROPSHIP
                    && dispatch.supplierId().equals(line.supplierId());
        }

        long shippedQuantity() {
            return order.lines().stream().filter(this::handles)
                    .mapToLong(line -> order.shipped().getOrDefault(line.lineId(), 0)).sum();
        }

        void requireShippable() {
            require(order.paymentStateEnum() == OrderPaymentState.PAID, PaymentErrorCode.PAYMENT_NOT_CONFIRMED);
            require(order.stateEnum() == TradeOrderState.ACTIVE, TradeErrorCode.ORDER_NOT_FULFILLABLE);
            require(order.delivery().method() == DeliveryMethod.SHIP, CommonErrorCode.INVALID_DELIVERY);
            require(order.refundBudget().held() == 0, TradeErrorCode.AFTERSALES_BLOCKS_NEW_SHIPMENT);
            require(order.lines().stream().filter(this::handles)
                    .anyMatch(line -> order.shippableQuantity(line.lineId()) > 0),
                    FulfillmentErrorCode.NO_REMAINING_SHIPMENT);
            if (dispatch != null)
                require(dispatch.isShippable(),
                        FulfillmentErrorCode.DISPATCH_NOT_SHIPPABLE);
        }
    }

    public WaybillPort.WaybillResult issueWaybill(Actor fulfillmentOperator, String key,
            WaybillIssueRequestDTO command) {
        Checks.notNull(command, "WAYBILL_ISSUE");
        var issue = runtime.uow().transact(tx -> {
            authorization.lockActiveUser(tx, fulfillmentOperator);
            var context = waybillRequest(tx, fulfillmentOperator, command);
            String requestKey = key == null
                    ? runtime.security().hash(runtime.codec().encode(command) + ":" + context.shippedQuantity())
                    : key;
            var identity = commandKernel.receiptIdentity(fulfillmentOperator, CommandId.ISSUE_WAYBILL, requestKey,
                    command);
            var prior = tx.findForUpdate(CommandReceipt.class, identity.id());
            if (prior.isPresent()) {
                var receipt = prior.get();
                require(receipt.fingerprint().equals(identity.fingerprint()), CommonErrorCode.IDEMPOTENCY_CONFLICT);
                require(receipt.resultType().equals("WaybillResult"), FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN);
                return new WaybillReservation(identity.id(), null,
                        runtime.codec().decode(receipt.resultJson(), WaybillPort.WaybillResult.class));
            }
            context.requireShippable();
            require(waybillConfigured(), FulfillmentErrorCode.WAYBILL_NOT_CONFIGURED);
            tx.save(new CommandReceipt(identity.id(), 0, fulfillmentOperator.userId(), "IssueWaybill",
                    identity.fingerprint(),
                    "WaybillPending", runtime.codec().encode(command), runtime.now()), -1);
            return new WaybillReservation(identity.id(), context.request(), null);
        });
        if (issue.replay() != null) {
            commandKernel.recordCommandOutcome(CommandExecutionOutcome.committed(true));
            return issue.replay();
        }
        WaybillPort.WaybillResult issued;
        try {
            issued = waybill.create(issue.request(), issue.reference());
        } catch (RuntimeException unavailable) {
            commandKernel.recordCommandOutcome(CommandExecutionOutcome.UNKNOWN_OUTCOME);
            var unknown = new BusinessException(FulfillmentErrorCode.WAYBILL_OUTCOME_UNKNOWN);
            unknown.addSuppressed(unavailable);
            runtime.log().warn(
                    "waybill.issue.unknown",
                    Map.of(
                            "orderId", command.orderId() == null ? "" : command.orderId(),
                            "merchantId", command.merchantId() == null ? "" : command.merchantId(),
                            "receiptId", issue.reference()),
                    unavailable);
            throw unknown;
        }
        runtime.uow().transact(tx -> {
            var receipt = tx.getForUpdate(CommandReceipt.class, issue.reference());
            tx.save(new CommandReceipt(receipt.id(), receipt.version() + 1, receipt.ownerId(), receipt.command(),
                    receipt.fingerprint(), "WaybillResult", runtime.codec().encode(issued), receipt.createdAt()),
                    receipt.version());
            return null;
        });
        runtime.uow().readOnly(tx -> {
            authorizeWaybillDisclosure(tx, fulfillmentOperator, command);
            return null;
        });
        commandKernel.recordCommandOutcome(CommandExecutionOutcome.committed(false));
        return issued;
    }

    private void authorizeWaybillDisclosure(
            com.yifulu.market.domain.shared.ReadRepository tx,
            Actor fulfillmentOperator,
            WaybillIssueRequestDTO command) {
        authorization.user(tx, fulfillmentOperator);
        String supplierId = command.supplierId() == null ? "" : command.supplierId().strip();
        String dispatchId = command.dispatchId() == null ? "" : command.dispatchId().strip();
        if (!supplierId.isEmpty() || !dispatchId.isEmpty()) {
            String supId = Checks.text(supplierId, "SUPPLIER", 80);
            String dispId = Checks.text(dispatchId, "DISPATCH", 80);
            authorization.supplier(tx, fulfillmentOperator, supId);
            var dispatch = tx.get(FulfillmentDispatch.class, dispId);
            require(dispatch.supplierId().equals(supId), CommonErrorCode.NOT_FOUND);
            return;
        }
        String merchantId = Checks.text(command.merchantId(), "MERCHANT", 80);
        String orderId = Checks.text(command.orderId(), "ORDER", 80);
        authorization.merchant(tx, fulfillmentOperator, merchantId, PermissionCatalog.MERCHANT_ORDER_SHIP);
        var order = tx.get(TradeOrder.class, orderId);
        require(order.merchantId().equals(merchantId), CommonErrorCode.NOT_FOUND);
    }

    private WaybillContext waybillRequest(Repository tx, Actor fulfillmentOperator,
            WaybillIssueRequestDTO command) {
        String carrierCode = Checks.text(command.carrierCode(), "CARRIER_CODE", 40);
        String supplierId = command.supplierId() == null ? "" : command.supplierId().strip();
        String dispatchId = command.dispatchId() == null ? "" : command.dispatchId().strip();

        if (!supplierId.isEmpty() || !dispatchId.isEmpty()) {
            String supId = Checks.text(supplierId, "SUPPLIER", 80);
            String dispId = Checks.text(dispatchId, "DISPATCH", 80);
            var supplier = authorization.supplier(tx, fulfillmentOperator, supId);
            var dispatch = tx.get(FulfillmentDispatch.class, dispId);
            require(dispatch.supplierId().equals(supId), CommonErrorCode.NOT_FOUND);
            var order = tx.getForUpdate(TradeOrder.class, dispatch.orderId());
            String itemSummary = dispatch.lines().get(0).title()
                    + (dispatch.lines().size() > 1 ? " 等" + dispatch.lines().size() + "款代发商品" : "");
            return new WaybillContext(new WaybillPort.WaybillRequest(
                    dispatch.merchantId(),
                    dispatch.orderId(),
                    carrierCode,
                    supplier.name(),
                    supplier.contactPhone(),
                    "源头合作厂家直发仓",
                    dispatch.receiver(),
                    dispatch.phone(),
                    dispatch.address(),
                    itemSummary), order, dispatch);
        }
        String merchantId = Checks.text(command.merchantId(), "MERCHANT", 80);
        String orderId = Checks.text(command.orderId(), "ORDER", 80);
        Merchant merchant = authorization.merchant(tx, fulfillmentOperator, merchantId,
                PermissionCatalog.MERCHANT_ORDER_SHIP);
        var order = tx.getForUpdate(TradeOrder.class, orderId);
        require(order.merchantId().equals(merchantId), CommonErrorCode.NOT_FOUND);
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
        return new WaybillContext(new WaybillPort.WaybillRequest(
                merchantId,
                orderId,
                carrierCode,
                senderName,
                senderPhone,
                senderAddr,
                order.delivery().receiver(),
                order.delivery().phone(),
                order.delivery().address(),
                itemSummary), order, null);
    }
}
