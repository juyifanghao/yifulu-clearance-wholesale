package com.yifulu.market.cases.fulfillment;

import com.yifulu.market.cases.identity.ActorAuthorization;
import com.yifulu.market.cases.shared.CaseRuntime;
import com.yifulu.market.cases.shared.CommandId;
import com.yifulu.market.cases.shared.CommandKernel;
import com.yifulu.market.cases.shared.ReceiptIdentity;
import com.yifulu.market.api.dto.fulfillment.DispatchShipRequestDTO;
import com.yifulu.market.api.dto.fulfillment.SupplierApiShipRequestDTO;
import com.yifulu.market.domain.merchant.model.valobj.MerchantErrorCode;
import com.yifulu.market.domain.shared.model.valobj.SharedDomainErrorCode;
import com.yifulu.market.types.CommonErrorCode;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.merchant.model.aggregate.Supplier;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.model.valobj.Actor;
import com.yifulu.market.domain.shared.model.valobj.DeliveryMethod;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.Checks;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Objects;
import static com.yifulu.market.types.BusinessException.require;

/** 供应商代发门户发货与外部 ERP API 鉴权、幂等回传协作者。 */
public final class SupplierDropshipFlow {
    private final CommandKernel commandKernel;
    private final ActorAuthorization authorization;
    private final CaseRuntime runtime;

    SupplierDropshipFlow(
            CommandKernel commandKernel,
            ActorAuthorization authorization,
            CaseRuntime runtime) {
        this.commandKernel = Objects.requireNonNull(commandKernel, "commandKernel");
        this.authorization = Objects.requireNonNull(authorization, "authorization");
        this.runtime = Objects.requireNonNull(runtime, "runtime");
    }

    Shipment dispatchShip(
            Actor supplierOperator, String key, DispatchShipRequestDTO command, FulfillmentCases fulfillment) {
        return commandKernel.write(supplierOperator, CommandId.DISPATCH_SHIP, key, command, Shipment.class,
                tx -> {
                    var dispatch = tx.get(FulfillmentDispatch.class, command.dispatchId());
                    authorization.supplier(tx, supplierOperator, dispatch.supplierId());
                },
                tx -> {
                    var dispatch = tx.get(FulfillmentDispatch.class, command.dispatchId());
                    require(command.quantities() != null && !command.quantities().isEmpty(),
                            SharedDomainErrorCode.EMPTY_SHIPMENT);
                    for (String lineId : command.quantities().keySet())
                        dispatch.line(lineId);
                    var order = tx.get(TradeOrder.class, dispatch.orderId());
                    require(order.delivery().method() == DeliveryMethod.SHIP,
                            SharedDomainErrorCode.DROPSHIP_PICKUP_NOT_SUPPORTED);
                    return fulfillment.createOrderShipment(tx, supplierOperator, dispatch.orderId(),
                            command.quantities(),
                            command.carrier(), command.carrierCode(),
                            command.trackingNo(), null, null, "SUPPLIER_PORTAL", "");
                });
    }

    String authenticateSupplierApi(String rawSupplierId, String rawApiKey) {
        if (rawSupplierId == null || rawSupplierId.isBlank() || rawApiKey == null || rawApiKey.isBlank()) {
            throw new BusinessException(CommonErrorCode.UNAUTHORIZED);
        }
        String trimmedId = rawSupplierId.strip();
        if (trimmedId.length() > 120 || rawApiKey.length() > 512) {
            throw new BusinessException(CommonErrorCode.UNAUTHORIZED);
        }
        byte[] candidateHash = runtime.security().hash(rawApiKey.strip()).getBytes(StandardCharsets.UTF_8);
        return commandKernel.readOnly(tx -> authenticatedSupplier(tx, trimmedId, candidateHash).id());
    }

    Shipment supplierApiShip(
            String supplierId, String rawApiKey, SupplierApiShipRequestDTO command, FulfillmentCases fulfillment) {
        if (supplierId == null || supplierId.isBlank() || rawApiKey == null || rawApiKey.isBlank()) {
            throw new BusinessException(CommonErrorCode.UNAUTHORIZED);
        }
        Checks.text(command.dispatchId(), "DISPATCH_ID", 80);
        String extNo = Checks.text(command.externalShipmentNo(), "EXTERNAL_SHIPMENT_NO", 100);
        String fingerprint = runtime.security().hash(runtime.codec().encode(command));
        String normalizedId = supplierId.strip();
        byte[] candidateHash = runtime.security().hash(rawApiKey.strip()).getBytes(StandardCharsets.UTF_8);
        String receiptId = runtime.security().hash("SUPPLIER_API\n" + normalizedId + "\n" + extNo);
        var receipt = new ReceiptIdentity(receiptId, fingerprint);
        Actor apiActor = new Actor("supplier:" + normalizedId);
        return commandKernel.writeWithIdentity(
                apiActor,
                CommandId.SUPPLIER_API_SHIP,
                receipt,
                Shipment.class,
                tx -> authenticatedSupplier(tx, normalizedId, candidateHash),
                tx -> ownedDispatch(tx, authenticatedSupplier(tx, normalizedId, candidateHash), command.dispatchId()),
                tx -> {
                    var supplier = authenticatedSupplier(tx, normalizedId, candidateHash);
                    var dispatch = ownedDispatch(tx, supplier, command.dispatchId());
                    require(command.quantities() != null && !command.quantities().isEmpty(),
                            SharedDomainErrorCode.EMPTY_SHIPMENT);
                    for (String lineId : command.quantities().keySet())
                        dispatch.line(lineId);
                    var order = tx.get(TradeOrder.class, dispatch.orderId());
                    require(order.delivery().method() == DeliveryMethod.SHIP,
                            SharedDomainErrorCode.DROPSHIP_PICKUP_NOT_SUPPORTED);
                    return fulfillment.createOrderShipment(tx, apiActor, dispatch.orderId(), command.quantities(),
                            command.carrier(), command.carrierCode(), command.trackingNo(), null, null,
                            "SUPPLIER_API", extNo);
                },
                (tx, shipment) -> verifyReplayShipment(tx,
                        authenticatedSupplier(tx, normalizedId, candidateHash), shipment, command.dispatchId()),
                runtime.security().hash(extNo));
    }

    private Supplier authenticatedSupplier(ReadRepository tx, String id, byte[] candidateHash) {
        var supplier = tx.find(Supplier.class, id)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.UNAUTHORIZED));
        if (supplier.apiKeyHash().isBlank() || !MessageDigest.isEqual(
                supplier.apiKeyHash().getBytes(StandardCharsets.UTF_8), candidateHash))
            throw new BusinessException(CommonErrorCode.UNAUTHORIZED);
        require(supplier.active(), MerchantErrorCode.SUPPLIER_DISABLED);
        return supplier;
    }

    private FulfillmentDispatch ownedDispatch(ReadRepository tx, Supplier supplier, String dispatchId) {
        return tx.find(FulfillmentDispatch.class, dispatchId)
                .filter(dispatch -> dispatch.supplierId().equals(supplier.id()))
                .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
    }

    private void verifyReplayShipment(
            ReadRepository tx, Supplier supplier, Shipment shipment, String requestedDispatch) {
        require(shipment.supplierId().equals(supplier.id()), CommonErrorCode.NOT_FOUND);
        // Older shipments can lack a dispatch ID when the order/supplier claim was absent.
        String dispatchId = shipment.dispatchId().isEmpty() ? requestedDispatch : shipment.dispatchId();
        var dispatch = ownedDispatch(tx, supplier, dispatchId);
        require(dispatch.merchantId().equals(shipment.merchantId())
                && dispatch.orderId().equals(shipment.orderId()), CommonErrorCode.NOT_FOUND);
    }
}
