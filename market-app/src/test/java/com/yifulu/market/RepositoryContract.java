package com.yifulu.market;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.operations.model.aggregate.CommandReceipt;
import com.yifulu.market.domain.operations.model.aggregate.OutboxEvent;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.types.BusinessException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Behavioural contract shared by every {@link UnitOfWork} implementation.
 *
 * <p>
 * Memory, File and JDBC back different deployments but must expose the same observable semantics for
 * versioning, query ordering/cursors, bulk reads and unique claims. This suite is the baseline that
 * makes a storage swap or projection change falsifiable.
 *
 * <p>
 * It intentionally asserts only semantics both implementations must share. Where the exception code
 * differs today (duplicate insert), the assertion stays at the {@link BusinessException} level; the
 * difference is tracked in the architecture governance problem inventory.
 */
final class RepositoryContract {

    private RepositoryContract() {
    }

    static void verify(UnitOfWork db, String prefix) {
        Instant now = Instant.parse("2026-01-01T00:00:00Z");
        String owner = prefix + "-owner";
        String merchant = prefix + "-merchant";

        // --- insert / find / version CAS -------------------------------------------------------
        db.transact(tx -> {
            tx.save(new InventoryItem(prefix + "-stock", 0, merchant, 10, 0, 0, true), -1);
            return null;
        });
        InventoryItem initial = db.readOnly(tx -> tx.get(InventoryItem.class, prefix + "-stock"));
        assertEquals(10, initial.available());
        assertEquals(0L, initial.version());

        assertThrows(BusinessException.class, () -> db.transact(tx -> {
            tx.save(new InventoryItem(prefix + "-stock", 0, merchant, 1, 0, 0, true), -1);
            return null;
        }));

        InventoryItem updated = db.transact(tx -> {
            var old = tx.get(InventoryItem.class, prefix + "-stock");
            var next = old.reserve(3);
            tx.save(next, old.version());
            return next;
        });
        assertEquals(1L, updated.version());
        assertEquals(3, db.readOnly(tx -> tx.get(InventoryItem.class, prefix + "-stock")).reserved());

        assertCode("VERSION_CONFLICT", () -> db.transact(tx -> {
            tx.save(new InventoryItem(prefix + "-stock", 2, merchant, 10, 0, 0, true), 0);
            return null;
        }));

        // --- exclusive locking read (findForUpdate / getForUpdate) -----------------------------
        InventoryItem locked = db.transact(tx -> {
            var present = tx.findForUpdate(InventoryItem.class, prefix + "-stock");
            assertTrue(present.isPresent());
            assertTrue(tx.findForUpdate(InventoryItem.class, prefix + "-missing-stock").isEmpty());
            return tx.getForUpdate(InventoryItem.class, prefix + "-stock");
        });
        assertEquals(1L, locked.version());
        assertEquals(3, locked.reserved());
        assertCode("NOT_FOUND", () -> db.transact(tx -> tx.getForUpdate(InventoryItem.class, prefix + "-missing")));

        // --- owner filter + id cursor ordering -------------------------------------------------
        for (char c : new char[]{'c', 'a', 'b'}) {
            String id = prefix + "-receipt-" + c;
            db.transact(tx -> {
                tx.save(new CommandReceipt(id, 0, owner, "cmd-" + c, "fp", "Test", "{}", now), -1);
                return null;
            });
        }
        List<String> ordered = db.readOnly(tx -> ids(tx.query(CommandReceipt.class,
                new Repository.Query(owner, null, null, null, 10))));
        assertEquals(List.of(prefix + "-receipt-a", prefix + "-receipt-b", prefix + "-receipt-c"), ordered);

        List<String> afterA = db.readOnly(tx -> ids(tx.query(CommandReceipt.class,
                new Repository.Query(owner, null, null, prefix + "-receipt-a", 10))));
        assertEquals(List.of(prefix + "-receipt-b", prefix + "-receipt-c"), afterA);

        List<String> limited = db.readOnly(tx -> ids(tx.query(CommandReceipt.class,
                new Repository.Query(owner, null, null, null, 2))));
        assertEquals(List.of(prefix + "-receipt-a", prefix + "-receipt-b"), limited);

        // --- merchant + state filter -----------------------------------------------------------
        db.transact(tx -> {
            tx.save(outbox(prefix + "-evt-new", merchant, "NEW", now), -1);
            tx.save(outbox(prefix + "-evt-sent", merchant, "SENT", now), -1);
            tx.save(outbox(prefix + "-other", prefix + "-other-merchant", "NEW", now), -1);
            return null;
        });
        List<String> newEvents = db.readOnly(tx -> ids(tx.query(OutboxEvent.class,
                new Repository.Query(null, merchant, "NEW", null, 10))));
        assertEquals(List.of(prefix + "-evt-new"), newEvents);

        // --- state aggregation without payload decoding ----------------------------------------
        var merchantStateCounts = db.readOnly(tx -> tx.countByState(OutboxEvent.class, merchant));
        assertEquals(Map.of("NEW", 1L, "SENT", 1L), merchantStateCounts);
        var globalStateCounts = db.readOnly(tx -> tx.countByState(OutboxEvent.class, null));
        assertTrue(globalStateCounts.getOrDefault("NEW", 0L) >= 2L);
        assertTrue(globalStateCounts.getOrDefault("SENT", 0L) >= 1L);

        // --- newest-first pagination -----------------------------------------------------------
        db.transact(tx -> {
            var old = tx.get(OutboxEvent.class, prefix + "-evt-new");
            tx.save(old.sent(), old.version());
            return null;
        });
        var firstPage = db.readOnly(tx -> tx.queryNewestPage(OutboxEvent.class,
                new Repository.Query(null, merchant, null, null, 1)));
        assertEquals(1, firstPage.entries().size());
        assertTrue(firstPage.nextCursor() != null, "expected a next cursor for a full page");
        var secondPage = db.readOnly(tx -> tx.queryNewestPage(OutboxEvent.class,
                new Repository.Query(null, merchant, null, firstPage.nextCursor(), 10)));
        List<String> all = new ArrayList<>();
        firstPage.entries().forEach(e -> all.add(e.item().id()));
        secondPage.entries().forEach(e -> all.add(e.item().id()));
        assertEquals(List.of(prefix + "-evt-new", prefix + "-evt-sent"), all);

        // --- bulk find -------------------------------------------------------------------------
        var bulk = db.readOnly(tx -> tx.findAll(CommandReceipt.class,
                List.of(prefix + "-receipt-c", prefix + "-receipt-a", prefix + "-missing",
                        prefix + "-receipt-a")));
        assertEquals(List.of(prefix + "-receipt-c", prefix + "-receipt-a"),
                new ArrayList<>(bulk.keySet()));

        // --- unique claim ----------------------------------------------------------------------
        db.transact(tx -> {
            tx.claim("rc", prefix + "-claim", "one");
            tx.claim("rc", prefix + "-claim", "one");
            return null;
        });
        assertEquals(Optional.of("one"), db.readOnly(tx -> tx.claimOwner("rc", prefix + "-claim")));
        assertCode("UNIQUE_CLAIM_CONFLICT", () -> db.transact(tx -> {
            tx.claim("rc", prefix + "-claim", "two");
            return null;
        }));
        db.transact(tx -> {
            tx.releaseClaim("rc", prefix + "-claim", "wrong");
            return null;
        });
        assertEquals(Optional.of("one"), db.readOnly(tx -> tx.claimOwner("rc", prefix + "-claim")));
        db.transact(tx -> {
            tx.releaseClaim("rc", prefix + "-claim", "one");
            return null;
        });
        assertTrue(db.readOnly(tx -> tx.claimOwner("rc", prefix + "-claim")).isEmpty());
    }

    private static OutboxEvent outbox(String id, String merchant, String state, Instant now) {
        return new OutboxEvent(id, 0, merchant, "TestEvent", "InventoryItem", "x", 0, "actor", now, Map.of(),
                state, 0, now);
    }

    private static List<String> ids(List<? extends com.yifulu.market.domain.shared.Aggregate> items) {
        return items.stream().map(com.yifulu.market.domain.shared.Aggregate::id).toList();
    }

    private static void assertCode(String expected, Runnable action) {
        BusinessException ex = assertThrows(BusinessException.class, action::run);
        assertEquals(expected, ex.code());
    }
}
