package com.yifulu.market.domain.inventory.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;

/** 报价只读可用量，提交先锁库存，再以锁定版本预占。所有操作使用结算事务。 */
public interface CheckoutStockRepository {
    int availableQuantity(String stockId);
    InventoryItem lockForReservation(String stockId);
    void reserve(InventoryItem lockedStock, int quantity);
}
