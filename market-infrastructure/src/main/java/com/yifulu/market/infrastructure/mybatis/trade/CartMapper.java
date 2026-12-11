package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 批发进货车受控原生 MyBatis Mapper（对应 cart 与 cart_item）。 */
public interface CartMapper {

    /** 按主键 ID 点查进货车主表（命中 PRIMARY）。 */
    @Select("""
            SELECT id, version, owner_id, updated_at
            FROM cart
            WHERE id = #{id}
            """)
    CartRow selectCartById(@Param("id") String id);

    /** 按买家 ID 点查进货车主表（命中 uk_cart_owner）。 */
    @Select("""
            SELECT id, version, owner_id, updated_at
            FROM cart
            WHERE owner_id = #{ownerId}
            """)
    CartRow selectCartByOwnerId(@Param("ownerId") String ownerId);

    /** 按进货车 ID 按显式加购顺序查询全部商品行（命中 ix_cart_item_order (cart_id, sort_order, listing_id)）。 */
    @Select("""
            SELECT cart_id, listing_id, merchant_id, quantity, seen_version, selected, sort_order, updated_at
            FROM cart_item
            WHERE cart_id = #{cartId}
            ORDER BY sort_order ASC, listing_id ASC
            """)
    List<CartItemRow> selectItemsByCartId(@Param("cartId") String cartId);

    /** 写入进货车主表。 */
    @Insert("""
            INSERT INTO cart (id, version, owner_id, updated_at)
            VALUES (#{row.id}, #{row.version}, #{row.ownerId}, #{row.updatedAt})
            """)
    int insertCart(@Param("row") CartRow row);

    /** 批量写入进货车明细子表（含显式 sort_order）。 */
    @Insert("""
            <script>
            INSERT INTO cart_item (
                cart_id, listing_id, merchant_id, quantity, seen_version, selected, sort_order, updated_at
            ) VALUES
            <foreach collection="items" item="item" separator=",">
                (#{item.cartId}, #{item.listingId}, #{item.merchantId}, #{item.quantity},
                 #{item.seenVersion}, #{item.selected}, #{item.sortOrder}, #{item.updatedAt})
            </foreach>
            </script>
            """)
    int insertItems(@Param("items") List<CartItemRow> items);

    /** 显式乐观锁推进进货车主表版本号（命中 PRIMARY）。 */
    @Update("""
            UPDATE cart
            SET version = version + 1,
                updated_at = #{updatedAt}
            WHERE id = #{id}
              AND version = #{expectedVersion}
            """)
    int updateCartOptimistic(
            @Param("id") String id,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 按复合主键增量更新单条进货车商品行（命中 PRIMARY (cart_id, listing_id)）。 */
    @Update("""
            UPDATE cart_item
            SET merchant_id = #{item.merchantId},
                quantity = #{item.quantity},
                seen_version = #{item.seenVersion},
                selected = #{item.selected},
                sort_order = #{item.sortOrder},
                updated_at = #{item.updatedAt}
            WHERE cart_id = #{item.cartId}
              AND listing_id = #{item.listingId}
            """)
    int updateItem(@Param("item") CartItemRow item);

    /** 按复合主键删除单条被移除的进货车商品行（命中 PRIMARY (cart_id, listing_id)）。 */
    @Delete("""
            DELETE FROM cart_item
            WHERE cart_id = #{cartId}
              AND listing_id = #{listingId}
            """)
    int deleteItem(@Param("cartId") String cartId, @Param("listingId") String listingId);
}
