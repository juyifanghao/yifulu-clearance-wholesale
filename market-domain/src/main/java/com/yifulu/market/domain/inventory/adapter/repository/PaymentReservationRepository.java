package com.yifulu.market.domain.inventory.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;

/** Inventory movements belonging to the caller's payment or refund transaction. */
public interface PaymentReservationRepository {
    StockReservation lock(String orderId);
    void confirm(StockReservation lockedReservation);
    void release(StockReservation lockedReservation);
}
