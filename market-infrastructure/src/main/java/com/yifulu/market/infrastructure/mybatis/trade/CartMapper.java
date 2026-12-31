package com.yifulu.market.infrastructure.mybatis.trade;

import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Param;

/** 批发进货车受控原生 MyBatis Mapper（对应 cart 与 cart_item）。 */
public interface CartMapper {

    /** 按主键 ID 点查进货车主表（命中 PRIMARY）。 */
    CartRow selectCartById(@Param("id") String id);

    /** 按主键 ID 悲观行锁查询进货车主表（命中 PRIMARY）。 */
    CartRow selectCartByIdForUpdate(@Param("id") String id);

    /** 按买家 ID 点查进货车主表（命中 uk_cart_owner）。 */
    CartRow selectCartByOwnerId(@Param("ownerId") String ownerId);

    /** 按进货车 ID 按显式加购顺序查询全部商品行（命中 ix_cart_item_order (cart_id, sort_order, listing_id)）。 */
    List<CartItemRow> selectItemsByCartId(@Param("cartId") String cartId);

    /** 写入进货车主表。 */
    int insertCart(@Param("row") CartRow row);

    /** 批量写入进货车明细子表（含显式 sort_order）。 */
    int insertItems(@Param("items") List<CartItemRow> items);

    /** 显式乐观锁推进进货车主表版本号（命中 PRIMARY）。 */
    int updateCartOptimistic(
            @Param("id") String id,
            @Param("updatedAt") LocalDateTime updatedAt,
            @Param("expectedVersion") long expectedVersion);

    /** 按复合主键批量增量更新进货车商品行（命中 PRIMARY (cart_id, listing_id)）。 */
    int updateItemsBatch(
            @Param("cartId") String cartId,
            @Param("items") List<CartItemRow> items);

    /** 按复合主键批量删除被移除的进货车商品行（命中 PRIMARY (cart_id, listing_id)）。 */
    int deleteItemsByListingIds(
            @Param("cartId") String cartId,
            @Param("listingIds") List<String> listingIds);
}
