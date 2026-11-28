package com.yifulu.market.infrastructure.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.inventory.adapter.repository.CheckoutStockRepository;
import com.yifulu.market.domain.shared.Repository;

/** 绑定调用方已打开的工作单元，库存写入与订单、预留及回执共用事务。 */
public final class TransactionalCheckoutStockRepository implements CheckoutStockRepository {
    private final Repository transaction;

    public TransactionalCheckoutStockRepository(Repository transaction) {
        this.transaction = transaction;
    }

    @Override
    public int availableQuantity(String stockId) {
        return transaction.get(InventoryItem.class, stockId).available();
    }

    @Override
    public InventoryItem lockForReservation(String stockId) {
        return transaction.getForUpdate(InventoryItem.class, stockId);
    }

    @Override
    public void reserve(InventoryItem lockedStock, int quantity) {
        transaction.save(lockedStock.reserve(quantity), lockedStock.version());
    }
}
