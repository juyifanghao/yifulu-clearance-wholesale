package com.yifulu.market.domain.merchant.adapter.repository;

import com.yifulu.market.domain.merchant.model.aggregate.Storefront;
import java.util.Optional;

/**
 * 商家公开店铺展示资料（{@link Storefront}）关系型仓储端口。
 *
 * <p>一商家对应一条店铺档案（主键即 {@code merchant_id}），敏感联系与默认自提地址经字段级 AAD 加密持久化。
 */
public interface StorefrontRelationalRepository {

    /** 按商家 ID 查询公开店铺资料。 */
    Optional<Storefront> findByMerchantId(String merchantId);

    /**
     * 基于显式预期版本执行创建或乐观锁更新：
     * <ul>
     *   <li>{@code expectedVersion < 0}：视为首次建档（要求 {@code storefront.version() == 0}）；</li>
     *   <li>{@code expectedVersion >= 0}：执行 {@code WHERE merchant_id = ? AND version = ?}，冲突抛出 {@code VERSION_CONFLICT}。</li>
     * </ul>
     */
    void upsertWithOptimisticLock(Storefront storefront, long expectedVersion);
}
