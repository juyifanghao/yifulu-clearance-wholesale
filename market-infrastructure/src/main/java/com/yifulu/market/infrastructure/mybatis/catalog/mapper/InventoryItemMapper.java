package com.yifulu.market.infrastructure.mybatis.catalog.mapper;

import com.yifulu.market.infrastructure.mybatis.catalog.row.InventoryItemRow;
import java.util.List;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 实物库存受控 MyBatis Mapper（显式 FOR UPDATE 行锁与显式乐观锁版本条件，零 legacy 列）。 */
public interface InventoryItemMapper {
    @Select("""
            SELECT id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota
            FROM inventory_item
            WHERE id = #{id}
            """)
    InventoryItemRow selectById(@Param("id") String id);

    /** 单条库存悲观行锁（InnoDB 当前读，杜绝并发超卖与 TAKE_ALL 一物二卖）。 */
    @Select("""
            SELECT id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota
            FROM inventory_item
            WHERE id = #{id}
            FOR UPDATE
            """)
    InventoryItemRow selectByIdForUpdate(@Param("id") String id);

    /** 批量库存按主键升序加悲观行锁（配合调用方预排序，杜绝多商品交叉锁顺序死锁）。 */
    @Select("""
            <script>
            SELECT id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota
            FROM inventory_item
            WHERE id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">
                #{id}
            </foreach>
            ORDER BY id ASC
            FOR UPDATE
            </script>
            """)
    List<InventoryItemRow> selectByIdsForUpdate(@Param("ids") List<String> ids);

    @Insert("""
            INSERT INTO inventory_item (
                id, version, merchant_id, on_hand, reserved, sold,
                replenishable, refund_restock_quota, updated_at
            ) VALUES (
                #{id}, #{version}, #{merchantId}, #{onHand}, #{reserved}, #{sold},
                #{replenishable}, #{refundRestockQuota}, CURRENT_TIMESTAMP(3)
            )
            """)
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
    @Update("""
            UPDATE inventory_item
            SET on_hand = #{onHand},
                reserved = #{reserved},
                sold = #{sold},
                replenishable = #{replenishable},
                refund_restock_quota = #{refundRestockQuota},
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP(3)
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateItemOptimistic(
            @Param("id") String id,
            @Param("onHand") int onHand,
            @Param("reserved") int reserved,
            @Param("sold") int sold,
            @Param("replenishable") int replenishable,
            @Param("refundRestockQuota") int refundRestockQuota,
            @Param("expectedVersion") long expectedVersion);

    /** 商家低库存检索，命中 ix_inventory_merchant_avail(merchant_id, on_hand, reserved, id)。 */
    @Select("""
            SELECT id, version, merchant_id, on_hand, reserved, sold, replenishable, refund_restock_quota
            FROM inventory_item
            WHERE merchant_id = #{merchantId}
              AND (on_hand - reserved) <= #{threshold}
            ORDER BY (on_hand - reserved) ASC, id ASC
            LIMIT #{limit}
            """)
    List<InventoryItemRow> selectLowStockByMerchant(
            @Param("merchantId") String merchantId,
            @Param("threshold") int threshold,
            @Param("limit") int limit);
}
