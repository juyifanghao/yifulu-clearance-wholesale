package com.yifulu.market.verification;

import com.yifulu.market.api.dto.ScalarRequests.AttributeHistoricalRefund;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalShipmentRefundIT {
    @Test
    void simultaneousAttributionsCannotAssignOneHistoricRefundToTwoParcels() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var history = HistoricalShipmentRefundTest.prepare(f, true);
            HistoricalShipmentRefundTest.omitBindings(f, history.afterId());
            var orderBefore = f.get(TradeOrder.class, history.order().id());
            var attempts = Executors.newFixedThreadPool(2);
            var barrier = new CyclicBarrier(2);
            try {
                var results = new ArrayList<Future<String>>();
                for (var parcel : List.of(history.first(), history.second())) {
                    String key = f.key();
                    results.add(attempts.submit(() -> {
                        barrier.await(10, TimeUnit.SECONDS);
                        try {
                            f.fulfill.attributeHistoricalRefund(SUPPORT, key,
                                    new AttributeHistoricalRefund(parcel.id(), history.line(), 1, "核实原退货回单"));
                            return "APPLIED";
                        } catch (BusinessException error) {
                            return error.code();
                        }
                    }));
                }
                assertEquals(Set.of("APPLIED", "HISTORICAL_REFUND_QUANTITY_EXCEEDED"),
                        Set.of(results.get(0).get(30, TimeUnit.SECONDS), results.get(1).get(30, TimeUnit.SECONDS)));
                assertEquals(1, List.of(history.first(), history.second()).stream()
                        .map(p -> f.get(Shipment.class, p.id()))
                        .mapToInt(p -> p.inTransitRefunded().getOrDefault(history.line(), 0)).sum());
                assertEquals(orderBefore, f.get(TradeOrder.class, history.order().id()));
            } finally {
                attempts.shutdownNow();
            }
        });
    }
}
