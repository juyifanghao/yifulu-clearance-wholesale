package com.yifulu.market.domain.fulfillment.adapter.repository;

import com.yifulu.market.domain.fulfillment.Shipment;
import com.yifulu.market.domain.trade.TradeOrder;
import java.util.Map;

public interface ShipmentRecordingRepository {
    TradeOrder lockOrder(String orderId);

    /** Returns the dispatch ID, or the historical empty reference when there is no claim. */
    String recordSupplierShipment(TradeOrder order, String supplierId, Map<String, Integer> quantities);

    void insertShipmentAndUpdateOrder(Shipment shipment, TradeOrder shippedOrder, long expectedOrderVersion);
}
