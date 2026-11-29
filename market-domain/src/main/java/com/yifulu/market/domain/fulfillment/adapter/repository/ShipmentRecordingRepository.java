package com.yifulu.market.domain.fulfillment.adapter.repository;

import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import java.util.Map;

public interface ShipmentRecordingRepository {
    /** Returns the dispatch ID, or the historical empty reference when there is no claim. */
    String recordSupplierShipment(String orderId, String supplierId, Map<String, Integer> quantities,
            Map<String, Integer> unshippedRefundedQty);

    void insertShipment(Shipment shipment);
}
