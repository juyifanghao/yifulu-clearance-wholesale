package com.yifulu.market.domain.inventory.adapter.repository;

import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import java.util.List;
import java.util.Optional;

/**
 * 实物库存关系型仓储接口（纯领域契约，零框架依赖）。
 *
 * <p>彻底剔除 {@code legacySnapshot} / {@code legacyStocktake} / {@code frozenLegacyRestockQuota} 历史包袱，
 * 强校验库存三量守恒（{@code onHand >= reserved >= 0}、{@code sold >= 0}、{@code 0 <= refundRestockQuota <= sold}）。
 */
public interface InventoryItemRelationalRepository {
    /** 按库存主键只读查询。 */
    Optional<InventoryItem> findById(String inventoryId);

    /** 悲观行锁查询单条库存（底层执行真实数据库 {@code SELECT ... FOR UPDATE}）。 */
    Optional<InventoryItem> findByIdForUpdate(String inventoryId);

    /**
     * 按库存主键升序批量加悲观行锁（内部强制去重并按 ID 升序执行 {@code SELECT ... FOR UPDATE}），
     * 杜绝多商品并发结算交叉锁顺序死锁。
     */
    List<InventoryItem> findByIdsForUpdate(List<String> inventoryIds);

    /** 新增库存记录（严禁携带历史盘点/冻结配额字段）。 */
    InventoryItem insert(InventoryItem item);

    /** 按乐观锁版本号更新库存并守卫三量守恒；冲突抛出 {@code VERSION_CONFLICT}。 */
    InventoryItem updateWithOptimisticLock(InventoryItem item, long expectedVersion);

    /** 按商家查询可用量不超过阈值的低库存清单（命中 {@code ix_inventory_merchant_avail} 索引）。 */
    List<InventoryItem> listLowStockByMerchant(String merchantId, int threshold, int limit);
}
