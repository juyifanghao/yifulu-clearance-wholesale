package com.yifulu.market.infrastructure.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.model.aggregate.StockReservation;
import com.yifulu.market.domain.inventory.adapter.repository.PaymentReservationRepository;
import com.yifulu.market.domain.shared.Repository;
import java.util.function.BiFunction;

public final class TransactionalPaymentReservationRepository implements PaymentReservationRepository {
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
        // StockReservation normalizes quantities to stock ID order, including on snapshot reload.
        for (var entry : hold.quantities().entrySet()) {
            var stock = transaction.getForUpdate(InventoryItem.class, entry.getKey());
            transaction.save(movement.apply(stock, entry.getValue()), stock.version());
        }
    }
}
