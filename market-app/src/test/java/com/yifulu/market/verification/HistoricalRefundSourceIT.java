package com.yifulu.market.verification;

import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.domain.trade.model.valobj.RefundBudget;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class HistoricalRefundSourceIT {
    @Test
    void twoIndependentCasesCannotAssignTheSameUnshippedUnit() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var history = HistoricalRefundSourceTest.prepare(f, 2, 1);
            var barrier = new CyclicBarrier(2);
            var executor = Executors.newFixedThreadPool(2);
            var results = new ArrayList<Future<String>>();
            try {
                for (int i = 0; i < 2; i++) {
                    var command = history.command(i, RefundBudget.UNSHIPPED);
                    String key = f.key();
                    results.add(executor.submit(() -> {
                        barrier.await(10, TimeUnit.SECONDS);
                        try {
                            f.after.attributeRefundSource(SUPPORT, key, command);
                            return "APPLIED";
                        } catch (BusinessException error) {
                            return error.code();
                        }
                    }));
                }
                var outcomes = new ArrayList<String>();
                for (var result : results)
                    outcomes.add(result.get(30, TimeUnit.SECONDS));
                assertEquals(1, Collections.frequency(outcomes, "APPLIED"));
                assertEquals(1, Collections.frequency(outcomes, "HISTORICAL_REFUND_QUANTITY_EXCEEDED"));
                int other = outcomes.indexOf("HISTORICAL_REFUND_QUANTITY_EXCEEDED");
                f.after.attributeRefundSource(SUPPORT, f.key(), history.command(other, history.parcel().id()));
                var budget = f.get(TradeOrder.class, history.order().id()).refundBudget();
                assertEquals(0, budget.pendingQuantity(history.line()));
                assertEquals(1, budget.unshippedRefundedQty().get(history.line()));
                assertEquals(1, budget.inTransitRefundedQty().get(history.line()));
                assertEquals(history.payment(), f.get(PaymentOrder.class, history.payment().id()));
            } finally {
                executor.shutdownNow();
            }
        });
    }
}
