package com.yifulu.market.domain.wholesale.adapter.repository;

import com.yifulu.market.domain.wholesale.model.aggregate.WholesaleOffer;
import java.util.Optional;

/** 批发供货及其阶梯价/公开图片/规格子表关系型仓储接口（纯领域契约，零框架依赖）。 */
public interface WholesaleOfferRelationalRepository {
    /** 按主键精确查询批发供货（含阶梯价、图片、规格子表）。 */
    Optional<WholesaleOffer> findById(String id);

    /** 按主键与归属商家 ID 联合查询，防止混淆代理人跨商家越权读写。 */
    Optional<WholesaleOffer> findByIdAndMerchantId(String id, String merchantId);

    /** 新增批发供货及关联子表。 */
    WholesaleOffer insert(WholesaleOffer offer);

    /** 按乐观锁版本号更新批发供货并原子刷新子表；冲突抛出 {@code VERSION_CONFLICT}。 */
    WholesaleOffer updateWithOptimisticLock(WholesaleOffer offer, long expectedVersion);
}
