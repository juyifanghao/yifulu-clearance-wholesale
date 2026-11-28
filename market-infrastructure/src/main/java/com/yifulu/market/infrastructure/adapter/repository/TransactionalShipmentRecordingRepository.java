package com.yifulu.market.infrastructure.adapter.repository;

import com.yifulu.market.domain.fulfillment.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.Shipment;
import com.yifulu.market.domain.fulfillment.adapter.repository.ShipmentRecordingRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.trade.TradeOrder;
import java.util.Map;

public final class TransactionalShipmentRecordingRepository implements ShipmentRecordingRepository {
    private final Repository transaction;

    public TransactionalShipmentRecordingRepository(Repository transaction) {
        this.transaction = transaction;
    }

    @Override
    public TradeOrder lockOrder(String orderId) {
        return transaction.getForUpdate(TradeOrder.class, orderId);
    }

    @Override
    public String recordSupplierShipment(TradeOrder order, String supplierId, Map<String, Integer> quantities) {
        var dispatchId = transaction.claimOwner("orderSupplierDispatch", order.id() + ":" + supplierId);
        if (dispatchId.isEmpty())
            return "";
        var dispatch = transaction.getForUpdate(FulfillmentDispatch.class, dispatchId.get());
        var shipped = dispatch.recordShipped(quantities, order.refundBudget().unshippedRefundedQty());
        transaction.save(shipped, dispatch.version());
        return dispatchId.get();
    }

    @Override
    public void insertShipmentAndUpdateOrder(Shipment shipment, TradeOrder shippedOrder, long expectedOrderVersion) {
        transaction.save(shipment, -1);
        transaction.save(shippedOrder, expectedOrderVersion);
    }
}
