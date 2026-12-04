package com.yifulu.market.verification;

import com.yifulu.market.api.dto.RecordLegacyStocktake;
import com.yifulu.market.cases.CatalogQueryService;
import com.yifulu.market.domain.aftersales.model.aggregate.AfterSalesCase;
import com.yifulu.market.domain.catalog.adapter.repository.*;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.operations.model.aggregate.ReviewRecord;
import com.yifulu.market.domain.shared.*;
import java.util.*;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import static com.yifulu.market.verification.CoreVerification.*;
import static org.junit.jupiter.api.Assertions.*;

class LegacyCatalogAvailabilityTest {
    @Test
    void publicCatalogUsesOneMerchantHistoryForVisibleLotsAndRefreshesAfterCount() {
        try (var f = new Fixture()) {
            var reads = new CountingCatalog(f.db);
            var catalog = new CatalogQueryService(f.s, reads);
            var fresh = f.lot("PIECE", 4);
            var wholesale = f.offer(1, 1, 5);
            assertEquals(2, catalog.catalog(null, null, null, null).items().size());
            assertStock(catalog.detail(wholesale.id()), "AVAILABLE", 5);
            assertTrue(reads.historyPages.isEmpty());

            var suspect = LegacyConsumedRestockTest.prepare(f, "SHELF");
            var healthyOld = LegacyClearanceRestockTest.prepare(f);
            var rows = catalog.catalog(null, null, null, null).items();
            var byListing = new HashMap<String, com.yifulu.market.cases.CatalogItemView>();
            for (var row : rows) {
                var item = (com.yifulu.market.cases.CatalogItemView) row;
                byListing.put(item.id(), item);
            }
            assertStock(byListing.get(suspect.stockId()), "PAUSED", 0);
            assertStock(byListing.get(healthyOld.stock()), "AVAILABLE", 1);
            assertStock(byListing.get(fresh.id()), "AVAILABLE", 4);
            assertStock(byListing.get(wholesale.id()), "AVAILABLE", 5);
            assertEquals(Map.of(AfterSalesCase.class, 1, ReviewRecord.class, 1, StockReservation.class, 1),
                    reads.historyPages);
            assertStock(catalog.detail(suspect.stockId()), "PAUSED", 0);

            var stock = f.get(InventoryItem.class, suspect.stockId());
            String photo = LegacyClearanceRestockTest.photo(f, 42);
            var anonymous = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                    stock.version(), 1, photo, "仅见一件，身份待查"));
            assertStock(catalog.detail(stock.id()), "SOLD_OUT", 0);
            assertStock((com.yifulu.market.cases.CatalogItemView) catalog.catalog(null, null, null, null).items()
                    .stream()
                    .filter(row -> stock.id().equals(((com.yifulu.market.cases.CatalogItemView) row).id()))
                    .findFirst().orElseThrow(),
                    "SOLD_OUT", 0);
            reject("OUT_OF_STOCK", () -> f.checkout.place(BUYER, f.key(),
                    new com.yifulu.market.api.dto.ScalarRequests.PlaceOrder(suspect.quoteId())));
            var booked = new RecordLegacyStocktake.Unit(suspect.sourceId(), suspect.lineId(), 1, "A",
                    "PREVIOUSLY_BOOKED");
            f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(stock.id(),
                    anonymous.version(), 1, photo, "依据原回补记录与实物标签找到 A", List.of(booked)));
            reads.historyPages.clear();
            assertStock(catalog.detail(stock.id()), "AVAILABLE", 1);
            assertTrue(reads.historyPages.isEmpty());
        }
    }

    @Test
    void countedShortageOverridesReservedUntilTheNextCount() {
        try (var f = new Fixture()) {
            var history = LegacyConsumedRestockTest.prepare(f, "RESERVED");
            var reads = new CountingCatalog(f.db);
            var catalog = new CatalogQueryService(f.s, reads);
            var stock = f.get(InventoryItem.class, history.stockId());
            String photo = LegacyClearanceRestockTest.photo(f, 43);
            var shortage = f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(
                    stock.id(), stock.version(), 0, photo, "预占一件，货架为空"));
            assertEquals(1, shortage.reserved());
            assertStock((com.yifulu.market.cases.CatalogItemView) catalog.catalog("CLEARANCE", null, null, null)
                    .items().get(0), "PAUSED", 0);
            assertStock(catalog.detail(stock.id()), "PAUSED", 0);
            f.inventory.recordLegacyStocktake(SUPPORT, f.key(), new RecordLegacyStocktake(
                    stock.id(), shortage.version(), 1, LegacyClearanceRestockTest.photo(f, 44), "实盘找到预占件"));
            assertStock(catalog.detail(stock.id()), "RESERVED", 0);
            assertTrue(reads.historyPages.isEmpty());
        }
    }

    private static void assertStock(com.yifulu.market.cases.CatalogItemView row, String status, int units) {
        assertNotNull(row);
        assertEquals(status, row.availability());
        assertEquals(units, row.available());
    }

    private record CountingCatalog(CatalogUnitOfWork delegate, Map<Class<?>, Integer> historyPages)
            implements
                CatalogUnitOfWork {
        CountingCatalog(CatalogUnitOfWork delegate) {
            this(delegate, new HashMap<>());
        }

        public <T> T transact(Function<Repository, T> work) {
            throw new AssertionError("Public catalog used a write transaction");
        }

        public <T> T readCatalog(Function<CatalogReadRepository, T> work) {
            return delegate.readCatalog(tx -> work.apply(new CatalogReadRepository() {
                public List<String> searchCatalogIds(CatalogQuery query) {
                    return tx.searchCatalogIds(query);
                }

                public <A extends Aggregate> Optional<A> find(Class<A> type, String id) {
                    return tx.find(type, id);
                }

                public <A extends Aggregate> Map<String, A> findAll(Class<A> type, Collection<String> ids) {
                    return tx.findAll(type, ids);
                }

                public <A extends Aggregate> List<A> query(Class<A> type, Repository.Query query) {
                    if (Set.of(AfterSalesCase.class, ReviewRecord.class, StockReservation.class).contains(type)) {
                        assertNotNull(query.merchantId());
                        assertTrue(query.limit() <= 200);
                        historyPages.merge(type, 1, Integer::sum);
                    }
                    return tx.query(type, query);
                }
            }));
        }
    }
}
