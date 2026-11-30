package com.yifulu.market.verification;

import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyStockIdentityIT {
    @Test
    void originalAfterHistoricalResale() throws Exception {
        IsolatedFulfillmentDatabase.verify(LegacyStockIdentityTest::originalAfterResale);
    }

    @Test
    void splitHistoricalCreditAndSeparateIntakes() throws Exception {
        IsolatedFulfillmentDatabase.verify(LegacyStockIdentityTest::splitCredit);
    }

    @Test
    void inspectedResaleReturnPreservesOriginalTag() throws Exception {
        IsolatedFulfillmentDatabase.verify(LegacyStockIdentityTest::resaleReturn);
    }

    @Test
    void deliveredReturnAndMissingBookedUnit() throws Exception {
        IsolatedFulfillmentDatabase.verify(LegacyStockIdentityTest::missingAAndDeliveredBSettleIndependently);
    }

    @Test
    void originalReceiptAndDepartedSerial() throws Exception {
        IsolatedFulfillmentDatabase.verify(LegacyStockIdentityTest::originalStock);
    }

    @Test
    void unresolvedRecoveryAndLateConditionApproval() throws Exception {
        IsolatedFulfillmentDatabase.verify(LegacyStockIdentityTest::unresolvedUnit);
    }

    @Test
    void concurrentDiscoveryAndOldApprovalAlwaysEndSuspended() throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var shelf = LegacyStockIdentityTest.Shelf.prepare(f, 2);
            var lot = shelf.lot();
            var empty = shelf.count(0, List.of(), List.of());
            var receipt = f.proof(SUPPORT, "WAREHOUSE_RECEIPT");
            var recovered = new RecordLegacyStocktake(lot.id(), empty.version(), 1, shelf.photo(), "找到一件须复审",
                    List.of(), List.of(shelf.original(1, "WH-1", "SOURCE_UNRESOLVED", receipt.id())));
            f.listings.suspendListing(SELLER, f.key(), new ListingSuspend(lot.id(), "旧送审"));
            var old = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(lot.id()));
            var decision = new ListingReview(lot.id(), old.contentVersion(), true, "依据先前所见");
            var start = new CyclicBarrier(2);
            var workers = Executors.newFixedThreadPool(2);
            try {
                var count = workers.submit(() -> {
                    start.await(15, TimeUnit.SECONDS);
                    return f.inventory.recordLegacyStocktake(SUPPORT, "find", recovered);
                });
                var approval = workers.submit(() -> {
                    start.await(15, TimeUnit.SECONDS);
                    try {
                        return f.listings.reviewListing(REVIEWER, "prior-review", decision).state();
                    } catch (BusinessException e) {
                        return e.code();
                    }
                });
                assertEquals(0, count.get(30, TimeUnit.SECONDS).available());
                assertTrue(
                        Set.of("PUBLISHED", "CONTENT_VERSION_CONFLICT").contains(approval.get(30, TimeUnit.SECONDS)));
                assertEquals("SUSPENDED", f.get(Listing.class, lot.id()).state());
                assertTrue(shelf.stock().conditionReviewPending());
                assertEquals(1, shelf.stock().onHand());
                assertEquals(0, shelf.stock().refundRestockQuota());
                assertEquals(1, shelf.stock().frozenLegacyRestockQuota());
                assertEquals(shelf.stock(), f.inventory.recordLegacyStocktake(SUPPORT, "find", recovered));
            } finally {
                workers.shutdownNow();
            }
        });
    }
}
