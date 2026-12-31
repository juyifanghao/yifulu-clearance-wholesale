package com.yifulu.market.infrastructure.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;

public final class TransactionalPaymentReservationRepository implements PaymentReservationRepository {
    private static final int BATCH_SIZE = 200;

    private final Repository transaction;

    public TransactionalPaymentReservationRepository(Repository transaction) {
        this.transaction = transaction;
    }

    @Override
    public StockReservation lock(String orderId) {
        return transaction.getForUpdate(StockReservation.class, orderId);
    }

    @Override
    public void confirm(StockReservation hold) {
        moveItems(hold, InventoryItem::confirm);
        transaction.save(hold.confirm(), hold.version());
    }

    @Override
    public void release(StockReservation hold) {
        moveItems(hold, InventoryItem::release);
        transaction.save(hold.release(), hold.version());
    }

    private void moveItems(StockReservation hold, BiFunction<InventoryItem, Integer, InventoryItem> movement) {
        Map<String, Integer> quantities = hold.quantities();
        if (quantities.isEmpty()) {
            return;
        }
        // StockReservation normalizes quantities to stock ID order, including on snapshot reload.
        if (transaction instanceof BatchInventoryMovementRepository batchRepository) {
            List<String> orderedIds = quantities.keySet().stream().sorted().toList();
            for (int start = 0; start < orderedIds.size(); start += BATCH_SIZE) {
                List<String> chunkIds = orderedIds.subList(start, Math.min(start + BATCH_SIZE, orderedIds.size()));
                List<InventoryItem> locked = batchRepository.findInventoryItemsByIdsForUpdate(chunkIds);
                Map<String, InventoryItem> lockedById = new LinkedHashMap<>(locked.size());
                for (InventoryItem item : locked) {
                    lockedById.put(item.id(), item);
                }
                var updates = new ArrayList<BatchInventoryMovementRepository.OptimisticInventoryUpdate>(
                        chunkIds.size());
                for (String stockId : chunkIds) {
                    InventoryItem stock = lockedById.get(stockId);
                    if (stock == null) {
                        throw new BusinessException(CommonErrorCode.NOT_FOUND);
                    }
                    updates.add(new BatchInventoryMovementRepository.OptimisticInventoryUpdate(
                            movement.apply(stock, quantities.get(stockId)), stock.version()));
                }
                batchRepository.updateInventoryItemsOptimisticBatch(updates);
            }
            return;
        }
        for (var entry : quantities.entrySet()) {
            var stock = transaction.getForUpdate(InventoryItem.class, entry.getKey());
            transaction.save(movement.apply(stock, entry.getValue()), stock.version());
        }
    }
}
