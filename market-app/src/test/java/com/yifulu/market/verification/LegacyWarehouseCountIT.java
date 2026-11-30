package com.yifulu.market.verification;

import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.VerifyLegacyFulfillment;
import com.yifulu.market.api.dto.VerifyLegacyRestockUnit;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.shared.Repository;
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
    void onlyThePhysicalSurplusCanBeReleasedOnce() throws Exception {
        IsolatedFulfillmentDatabase.verify(LegacyConsumedRestockTest::onlyThePhysicalSurplusCanBeReleasedOnce);
    }

    @Test
    void reservedUnitCannotBackFreshCreditAfterRealRefundAndRecount() throws Exception {
        IsolatedFulfillmentDatabase
                .verify(LegacyConsumedRestockTest::reservedUnitCannotBackFreshCreditAfterRealRefundAndRecount);
    }

    @Test
    void foundBookedUnitRestoresTheWriteDownWithoutCreatingAnAllowance() throws Exception {
        IsolatedFulfillmentDatabase
                .verify(LegacyConsumedRestockTest::foundBookedUnitRestoresTheWriteDownWithoutCreatingAnAllowance);
    }

    @Test
    void verificationCannotConsumeAnIdentityWithdrawnByConcurrentRecount() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var h = LegacyConsumedRestockTest.prepare(f, "SHELF");
            var item = f.get(InventoryItem.class, h.stockId());
            var returned = f.db.readOnly(tx -> tx.query(AfterSalesCase.class, Repository.Query.all())).stream()
                    .filter(after -> after.orderId().equals(h.keptOrderId())).findFirst().orElseThrow();
            String line = returned.allocation().quantities().keySet().iterator().next();
            String proof = LegacyClearanceRestockTest.photo(f, 94);
            var booked = new RecordLegacyStocktake.Unit(h.sourceId(), h.lineId(), 1, "A", "PREVIOUSLY_BOOKED");
            var extra = new RecordLegacyStocktake.Unit(returned.id(), line, 1, "B", "NEW_RETURN");
            var counted = f.inventory.recordLegacyStocktake(SUPPORT, "initial-count", new RecordLegacyStocktake(
                    item.id(), item.version(), 2, proof, "在库 A 和新返仓 B", List.of(booked, extra)));
            var withdrawal = new RecordLegacyStocktake(item.id(), counted.version(), 1, proof, "仅 A 仍在仓内",
                    List.of(booked));
            var verify = new VerifyLegacyRestockUnit(returned.id(), line, 1, "B", proof, "核对 B");
            var start = new CyclicBarrier(2);
            var threads = Executors.newFixedThreadPool(2);
            try {
                var recount = threads.submit(() -> {
                    start.await(15, TimeUnit.SECONDS);
                    try {
                        f.inventory.recordLegacyStocktake(SUPPORT, "withdraw", withdrawal);
                        return "withdrawn";
                    } catch (BusinessException ex) {
                        return ex.code();
                    }
                });
                var verification = threads.submit(() -> {
                    start.await(15, TimeUnit.SECONDS);
                    try {
                        f.inventory.verifyLegacyRestockUnit(SUPPORT, "verify", verify);
                        return "verified";
                    } catch (BusinessException ex) {
                        return ex.code();
                    }
                });
                var outcome = List.of(recount.get(30, TimeUnit.SECONDS), verification.get(30, TimeUnit.SECONDS));
                var end = f.get(InventoryItem.class, item.id());
                boolean didVerify = outcome.get(1).equals("verified");
                assertEquals(didVerify
                        ? List.of("VERSION_CONFLICT", "verified")
                        : List.of("withdrawn", "LEGACY_STOCKTAKE_LIMIT"), outcome);
                assertEquals(didVerify ? 1 : 0, end.refundRestockQuota());
                assertEquals(didVerify ? 0 : 1, end.frozenLegacyRestockQuota());
                assertEquals(didVerify ? "SUSPENDED" : "PUBLISHED", f.get(Listing.class, item.id()).state());
                assertEquals(counted.version() + 1, end.version());
                assertEquals(1, end.onHand());
                assertEquals(0, end.legacyStocktake().releaseLimit());
            } finally {
                threads.shutdownNow();
            }
        });
    }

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
