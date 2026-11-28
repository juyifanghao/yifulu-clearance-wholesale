package com.yifulu.market.domain.payment.service;

import com.yifulu.market.domain.inventory.StockReservation;
import com.yifulu.market.domain.trade.TradeOrder;
import java.time.Instant;

public final class PaymentCapture {
    private PaymentCapture() {
    }

    /** A closing order can still consume its reservation if the provider received payment by the deadline. */
    public static boolean canConfirmReservation(TradeOrder order, StockReservation hold, Instant paidAt) {
        return (order.state().equals("PENDING_PAYMENT") || order.state().equals("CLOSING"))
                && hold.state().equals("RESERVED") && !paidAt.isAfter(order.expiresAt());
    }
}
