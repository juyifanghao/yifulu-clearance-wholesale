package com.yifulu.market.infrastructure.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import java.util.List;

/** 关系型仓储向支付库存预留提供的按主键升序批量加锁与单句乐观锁批量更新扩展契约。 */
public interface BatchInventoryMovementRepository {
    record OptimisticInventoryUpdate(InventoryItem next, long expectedVersion) {}

    /** 按主键升序批量悲观行锁（ORDER BY id ASC FOR UPDATE），杜绝多商品交叉死锁。 */
    List<InventoryItem> findInventoryItemsByIdsForUpdate(List<String> stockIds);

    /** 单句参数化 CASE WHEN 批量乐观锁更新，并强断言受影响行数等于批次大小。 */
    void updateInventoryItemsOptimisticBatch(List<OptimisticInventoryUpdate> updates);
}
