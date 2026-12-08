package com.yifulu.market.domain.cart.adapter.repository;

import com.yifulu.market.domain.cart.model.aggregate.Cart;
import java.util.Optional;

/** 批发进货车纯领域关系型仓储端口（对应 cart 与 cart_item 表）。 */
public interface CartRelationalRepository {
    /** 按买家 ID 查询其唯一进货车（含全部明细行）。 */
    Optional<Cart> findByOwnerId(String ownerId);

    /** 按进货车主键 ID 查询（含全部明细行）。 */
    Optional<Cart> findById(String cartId);

    /** 同事务原子写入进货车主表与明细子表；uk_cart_owner 冲突映射受控业务异常。 */
    void insert(Cart cart);

    /** 基于显式乐观锁更新进货车主表并同事务原子替换明细子表；版本不匹配抛 VERSION_CONFLICT。 */
    void updateWithOptimisticLock(Cart cart, long expectedVersion);
}
