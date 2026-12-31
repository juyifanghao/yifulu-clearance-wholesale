package com.yifulu.market.infrastructure.adapter.repository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;

/** 验证 TransactionalPaymentReservationRepository 批量锁行与批量乐观锁冲突语义。 */
class TransactionalPaymentReservationRepositoryUnitTest {
    private static final Instant NOW = Instant.parse("2026-12-31T00:00:00Z");

    @Test
    void confirmUsesSortedBatchLockAndBatchOptimisticUpdate() {
        var lockedBatches = new ArrayList<List<String>>();
        var updatedBatches = new ArrayList<List<BatchInventoryMovementRepository.OptimisticInventoryUpdate>>();
        var savedReservation = new AtomicBoolean(false);

        Map<String, InventoryItem> store = new LinkedHashMap<>();
        store.put("stk_a", new InventoryItem("stk_a", 2L, "m_1", 10, 4, 0, true, 0));
        store.put("stk_b", new InventoryItem("stk_b", 5L, "m_1", 20, 6, 0, true, 0));

        Repository repo = new StubBatchRepository(store, lockedBatches, updatedBatches, savedReservation, false);
        var paymentReservations = new TransactionalPaymentReservationRepository(repo);
        var hold = new StockReservation(
                "ord_1", 1L, "u_buyer_1", "m_1", Map.of("stk_b", 3, "stk_a", 2), NOW.plusSeconds(600), "RESERVED");

        paymentReservations.confirm(hold);

        assertEquals(List.of(List.of("stk_a", "stk_b")), lockedBatches, "Lock order must be sorted by stockId");
        assertEquals(1, updatedBatches.size(), "Must issue single batch optimistic update");
        List<BatchInventoryMovementRepository.OptimisticInventoryUpdate> batch = updatedBatches.get(0);
        assertEquals(2, batch.size());
        assertEquals("stk_a", batch.get(0).next().id());
        assertEquals(2L, batch.get(0).expectedVersion());
        assertEquals(2, batch.get(0).next().reserved());
        assertEquals(2, batch.get(0).next().sold());
        assertEquals("stk_b", batch.get(1).next().id());
        assertEquals(5L, batch.get(1).expectedVersion());
        assertEquals(3, batch.get(1).next().reserved());
        assertEquals(3, batch.get(1).next().sold());
        assertTrue(savedReservation.get(), "StockReservation must be saved after batch stock update succeeds");
    }

    @Test
    void batchOptimisticConflictAbortsBeforeSavingReservation() {
        var lockedBatches = new ArrayList<List<String>>();
        var updatedBatches = new ArrayList<List<BatchInventoryMovementRepository.OptimisticInventoryUpdate>>();
        var savedReservation = new AtomicBoolean(false);

        Map<String, InventoryItem> store = Map.of(
                "stk_a", new InventoryItem("stk_a", 2L, "m_1", 10, 4, 0, true, 0),
                "stk_b", new InventoryItem("stk_b", 5L, "m_1", 20, 6, 0, true, 0));

        Repository repo = new StubBatchRepository(store, lockedBatches, updatedBatches, savedReservation, true);
        var paymentReservations = new TransactionalPaymentReservationRepository(repo);
        var hold = new StockReservation(
                "ord_2", 1L, "u_buyer_1", "m_1", Map.of("stk_a", 2, "stk_b", 3), NOW.plusSeconds(600), "RESERVED");

        BusinessException ex = assertThrows(BusinessException.class, () -> paymentReservations.release(hold));
        assertEquals(CommonErrorCode.VERSION_CONFLICT.code(), ex.code());
        assertFalse(savedReservation.get(), "StockReservation must NOT be saved when batch optimistic lock fails");
    }

    @Test
    void missingInventoryItemInBatchThrowsNotFound() {
        var lockedBatches = new ArrayList<List<String>>();
        var updatedBatches = new ArrayList<List<BatchInventoryMovementRepository.OptimisticInventoryUpdate>>();
        var savedReservation = new AtomicBoolean(false);

        Map<String, InventoryItem> store = Map.of(
                "stk_a", new InventoryItem("stk_a", 2L, "m_1", 10, 4, 0, true, 0));

        Repository repo = new StubBatchRepository(store, lockedBatches, updatedBatches, savedReservation, false);
        var paymentReservations = new TransactionalPaymentReservationRepository(repo);
        var hold = new StockReservation(
                "ord_3", 1L, "u_buyer_1", "m_1", Map.of("stk_a", 2, "stk_missing", 1), NOW.plusSeconds(600),
                "RESERVED");

        BusinessException ex = assertThrows(BusinessException.class, () -> paymentReservations.confirm(hold));
        assertEquals(CommonErrorCode.NOT_FOUND.code(), ex.code());
        assertTrue(updatedBatches.isEmpty());
        assertFalse(savedReservation.get());
    }

    private static final class StubBatchRepository implements Repository, BatchInventoryMovementRepository {
        private final Map<String, InventoryItem> store;
        private final List<List<String>> lockedBatches;
        private final List<List<OptimisticInventoryUpdate>> updatedBatches;
        private final AtomicBoolean savedReservation;
        private final boolean failOptimisticLock;

        private StubBatchRepository(
                Map<String, InventoryItem> store,
                List<List<String>> lockedBatches,
                List<List<OptimisticInventoryUpdate>> updatedBatches,
                AtomicBoolean savedReservation,
                boolean failOptimisticLock) {
            this.store = store;
            this.lockedBatches = lockedBatches;
            this.updatedBatches = updatedBatches;
            this.savedReservation = savedReservation;
            this.failOptimisticLock = failOptimisticLock;
        }

        @Override
        public List<InventoryItem> findInventoryItemsByIdsForUpdate(List<String> stockIds) {
            lockedBatches.add(List.copyOf(stockIds));
            var out = new ArrayList<InventoryItem>();
            for (String id : stockIds) {
                InventoryItem item = store.get(id);
                if (item != null) {
                    out.add(item);
                }
            }
            return out;
        }

        @Override
        public void updateInventoryItemsOptimisticBatch(List<OptimisticInventoryUpdate> updates) {
            updatedBatches.add(List.copyOf(updates));
            if (failOptimisticLock) {
                throw new BusinessException(CommonErrorCode.VERSION_CONFLICT);
            }
        }

        @Override
        public void save(Aggregate value, long expectedVersion) {
            if (value instanceof StockReservation) {
                savedReservation.set(true);
            }
        }

        @Override
        public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
            return Optional.empty();
        }

        @Override
        public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
            return Optional.empty();
        }

        @Override
        public <T extends Aggregate> List<T> query(Class<T> type, Query query) {
            return List.of();
        }
    }
}
