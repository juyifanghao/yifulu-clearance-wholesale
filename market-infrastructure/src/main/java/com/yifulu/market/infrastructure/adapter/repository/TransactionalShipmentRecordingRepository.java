package com.yifulu.market.infrastructure.adapter.repository;

import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRecordingRepository;
import com.yifulu.market.domain.shared.Repository;
import java.util.Map;

public final class TransactionalShipmentRecordingRepository implements ShipmentRecordingRepository {
    private final Repository transaction;

    public TransactionalShipmentRecordingRepository(Repository transaction) {
        this.transaction = transaction;
    }

    @Override
    public String recordSupplierShipment(String orderId, String supplierId, Map<String, Integer> quantities,
            Map<String, Integer> unshippedRefundedQty) {
        var dispatchId = transaction.claimOwner("orderSupplierDispatch", orderId + ":" + supplierId);
        if (dispatchId.isEmpty())
            return "";
        var dispatch = transaction.getForUpdate(FulfillmentDispatch.class, dispatchId.get());
        var shipped = dispatch.recordShipped(quantities, unshippedRefundedQty);
        transaction.save(shipped, dispatch.version());
        return dispatchId.get();
    }

    @Override
    public void insertShipment(Shipment shipment) {
        transaction.save(shipment, -1);
    }
}
