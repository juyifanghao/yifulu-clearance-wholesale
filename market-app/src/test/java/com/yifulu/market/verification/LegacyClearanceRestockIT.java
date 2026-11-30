package com.yifulu.market.verification;

import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.api.dto.ScalarRequests.*;
import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.types.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyClearanceRestockIT {
    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void simultaneousRecoveryOfOneUnidentifiedUnitRequiresNewConditionReview(boolean sameKey) throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var history = LegacyConsumedRestockTest.prepare(f, "SHELF");
            var lot = f.get(ClearanceLot.class, history.stockId());
            var before = f.get(InventoryItem.class, history.stockId());
            String photo = LegacyClearanceRestockTest.photo(f, 71);
            var shortage = f.inventory.recordLegacyStocktake(SUPPORT, f.key(),
                    new RecordLegacyStocktake(before.id(), before.version(), 0, photo, "批次盘亏"));
            var document = f.evidenceCases.upload(SUPPORT, f.key(),
                    new EvidenceUpload("application/pdf", PDF, "WAREHOUSE_RECEIPT"));
            var unit = new RecordLegacyStocktake.OriginalUnit(lot.assets().get(0).assetRef(), 1, "RECOVERED-71",
                    document.id(), "SOURCE_UNRESOLVED", true);
            var command = new RecordLegacyStocktake(before.id(), shortage.version(), 1, photo,
                    "逐件核实入库单，单件来源待考", List.of(), List.of(unit));
            String firstKey = f.key();
            var pool = Executors.newFixedThreadPool(2);
            var start = new CyclicBarrier(2);
            try {
                var results = new ArrayList<Future<String>>();
                for (String key : List.of(firstKey, sameKey ? firstKey : f.key())) {
                    results.add(pool.submit(() -> {
                        start.await(10, TimeUnit.SECONDS);
                        try {
                            f.inventory.recordLegacyStocktake(SUPPORT, key, command);
                            return "APPLIED";
                        } catch (BusinessException error) {
                            return error.code();
                        }
                    }));
                }
                var outcomes = new TreeSet<String>();
                for (var result : results)
                    outcomes.add(result.get(30, TimeUnit.SECONDS));
                assertEquals(sameKey ? Set.of("APPLIED") : Set.of("APPLIED", "VERSION_CONFLICT"), outcomes);
            } finally {
                pool.shutdownNow();
            }
            var recovered = f.get(InventoryItem.class, before.id());
            assertEquals(shortage.version() + 1, recovered.version());
            assertEquals(1, recovered.onHand());
            assertEquals(0, recovered.available());
            assertEquals(shortage.refundRestockQuota(), recovered.refundRestockQuota());
            assertEquals(shortage.frozenLegacyRestockQuota(), recovered.frozenLegacyRestockQuota());
            assertEquals("SUSPENDED", f.get(Listing.class, before.id()).state());
            var submitted = f.listings.resubmitListing(SELLER, f.key(), new ListingResubmit(before.id()));
            reject("CONTENT_VERSION_CONFLICT", () -> f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReview(before.id(), lot.version(), true, "旧版本的审核")));
            f.listings.reviewListing(REVIEWER, f.key(),
                    new ListingReview(before.id(), submitted.contentVersion(), true, "按新披露核验该件成色"));
            assertEquals(1, f.get(InventoryItem.class, before.id()).available());
            f.paid(f.order(before.id(), 1));
            assertEquals(0, f.get(InventoryItem.class, before.id()).available());
        });
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void conflictingUnitOrTagCanReleaseOnlyOnce(boolean sameSourceUnit) throws Exception {
        IsolatedFulfillmentDatabase.verify(f -> {
            var history = LegacyClearanceRestockTest.prepare(f);
            var pool = Executors.newFixedThreadPool(2);
            var start = new CyclicBarrier(2);
            var results = new ArrayList<Future<String>>();
            try {
                String batchPhoto = LegacyClearanceRestockTest.photo(f, 1);
                for (int i = 0; i < 2; i++) {
                    var command = history.unit(sameSourceUnit ? 1 : i + 1, sameSourceUnit ? "TAG-" + i : "TAG",
                            batchPhoto);
                    String key = f.key();
                    results.add(pool.submit(() -> {
                        start.await(10, TimeUnit.SECONDS);
                        try {
                            f.inventory.verifyLegacyRestockUnit(SUPPORT, key, command);
                            return "APPLIED";
                        } catch (BusinessException ex) {
                            return ex.code();
                        }
                    }));
                }
                assertEquals(Set.of("APPLIED", "UNIQUE_CLAIM_CONFLICT"),
                        Set.of(results.get(0).get(30, TimeUnit.SECONDS), results.get(1).get(30, TimeUnit.SECONDS)));
                var stock = f.get(InventoryItem.class, history.stock());
                assertEquals(1, stock.frozenLegacyRestockQuota());
                assertEquals(1, stock.refundRestockQuota());
            } finally {
                pool.shutdownNow();
            }
        });
    }
}
