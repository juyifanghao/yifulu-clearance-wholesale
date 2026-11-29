package com.yifulu.market.verification;

import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.api.dto.ScalarRequests.PlaceOrder;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyWarehouseCountIT {
    @Test
    void staleQuoteCannotClaimStockDuringAZeroCount() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var history = LegacyConsumedRestockTest.prepare(f, "SHELF");
            var stock = f.get(InventoryItem.class, history.stockId());
            String proof = LegacyClearanceRestockTest.photo(f, 21);
            long orders = f.count(TradeOrder.class);
            var start = new CyclicBarrier(2);
            var threads = Executors.newFixedThreadPool(2);
            try {
                var count = threads.submit(() -> {
                    start.await(15, TimeUnit.SECONDS);
                    return f.inventory.recordLegacyStocktake(SUPPORT, "zero-count", new RecordLegacyStocktake(
                            stock.id(), stock.version(), 0, proof, "仓内货架无可售实物"));
                });
                var checkout = threads.submit(() -> {
                    start.await(15, TimeUnit.SECONDS);
                    return assertThrows(BusinessException.class, () -> f.checkout.place(BUYER, "stale-quote",
                            new PlaceOrder(history.quoteId()))).code();
                });
                assertTrue(Set.of("LEGACY_STOCK_REVIEW_REQUIRED", "OUT_OF_STOCK")
                        .contains(checkout.get(30, TimeUnit.SECONDS)));
                assertEquals(0, count.get(30, TimeUnit.SECONDS).onHand());
                assertEquals(orders, f.count(TradeOrder.class));
                assertEquals(0, f.get(InventoryItem.class, stock.id()).reserved());
            } finally {
                threads.shutdownNow();
            }
        });
    }

    @Test
    void twoReviewersCannotReleaseTheSamePaidOrderTwice() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var history = LegacyConsumedRestockTest.prepare(f, "PAID");
            var stock = f.get(InventoryItem.class, history.stockId());
            var supportProof = LegacyClearanceRestockTest.photo(f, 24);
            var adminProof = f.proof(ADMIN, "AFTERSALES").id();
            var counted = f.inventory.recordLegacyStocktake(SUPPORT, "count", new RecordLegacyStocktake(
                    stock.id(), stock.version(), 1, supportProof, "核实已付款待履约件"));
            var orderBefore = f.get(TradeOrder.class, history.openOrderId());
            assertEquals("PAID", orderBefore.paymentState());
            assertEquals(1, counted.legacyStocktake().orderUnitsRemaining());
            var start = new CyclicBarrier(2);
            var threads = Executors.newFixedThreadPool(2);
            var results = new ArrayList<Future<String>>();
            try {
                for (var entry : Map.of(SUPPORT, supportProof, ADMIN, adminProof).entrySet()) {
                    var command = new VerifyLegacyFulfillment(stock.id(), counted.version(), history.openOrderId(),
                            entry.getValue(), "核对实物与原单");
                    results.add(threads.submit(() -> {
                        start.await(15, TimeUnit.SECONDS);
                        try {
                            f.inventory.verifyLegacyFulfillment(entry.getKey(), "verify", command);
                            return "verified";
                        } catch (BusinessException e) {
                            return e.code();
                        }
                    }));
                }
                assertEquals(Set.of("verified", "VERSION_CONFLICT"),
                        Set.of(results.get(0).get(30, TimeUnit.SECONDS), results.get(1).get(30, TimeUnit.SECONDS)));
                var after = f.get(InventoryItem.class, stock.id());
                assertEquals(0, after.legacyStocktake().orderUnitsRemaining());
                assertTrue(after.legacyStocktake().pendingOrders().isEmpty());
                assertEquals(0, after.available());
                assertEquals(orderBefore, f.get(TradeOrder.class, history.openOrderId()));
            } finally {
                threads.shutdownNow();
            }
        });
    }
}
