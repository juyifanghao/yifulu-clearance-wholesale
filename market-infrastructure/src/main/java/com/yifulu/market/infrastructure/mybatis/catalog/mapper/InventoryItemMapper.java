package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemOptimisticUpdate;
import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemRow;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 实物库存受控 MyBatis Mapper（显式 FOR UPDATE 行锁与显式乐观锁版本条件，零 legacy 列）。 */
public interface InventoryItemMapper {
    InventoryItemRow selectById(@Param("id") String id);

    /** 单条库存悲观行锁（InnoDB 当前读，杜绝并发超卖与 TAKE_ALL 一物二卖）。 */
    InventoryItemRow selectByIdForUpdate(@Param("id") String id);

    /** 批量库存按主键升序加悲观行锁（配合调用方预排序，杜绝多商品交叉锁顺序死锁）。 */
    List<InventoryItemRow> selectByIdsForUpdate(@Param("ids") List<String> ids);

    int insertItem(
            @Param("id") String id,
            @Param("version") long version,
            @Param("merchantId") String merchantId,
            @Param("onHand") int onHand,
            @Param("reserved") int reserved,
            @Param("sold") int sold,
            @Param("replenishable") int replenishable,
            @Param("refundRestockQuota") int refundRestockQuota);

    /** 显式乐观锁更新库存，配合数据库 CHECK 约束共同守卫三量守恒。 */
    int updateItemOptimistic(
            @Param("id") String id,
            @Param("onHand") int onHand,
            @Param("reserved") int reserved,
            @Param("sold") int sold,
            @Param("replenishable") int replenishable,
            @Param("refundRestockQuota") int refundRestockQuota,
            @Param("expectedVersion") long expectedVersion);

    /** 单句参数化 CASE WHEN 批量乐观锁更新库存（命中 PRIMARY，调用方须强断言 affected == items.size()）。 */
    int updateItemsOptimisticBatch(@Param("items") List<InventoryItemOptimisticUpdate> items);

    /** 商家低库存检索，命中 ix_inventory_merchant_avail(merchant_id, on_hand, reserved, id)。 */
    List<InventoryItemRow> selectLowStockByMerchant(
            @Param("merchantId") String merchantId,
            @Param("threshold") int threshold,
            @Param("limit") int limit);
}
