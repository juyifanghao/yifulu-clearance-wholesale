package com.yifulu.market.domain.wholesale.adapter.repository;

import com.yifulu.market.domain.wholesale.model.aggregate.MixedBatchPolicy;
import java.util.Optional;

/** 批发混批策略关系型仓储接口（纯领域契约，零框架依赖）。 */
public interface MixedBatchPolicyRelationalRepository {
    /** 按主键精确查询混批策略。 */
    Optional<MixedBatchPolicy> findById(String id);

    /** 按主键与归属商家 ID 联合查询，防止混淆代理人跨商家越权读写。 */
    Optional<MixedBatchPolicy> findByIdAndMerchantId(String id, String merchantId);

    /** 新增混批策略。 */
    MixedBatchPolicy insert(MixedBatchPolicy policy);

    /** 按乐观锁版本号更新混批策略；冲突抛出 {@code VERSION_CONFLICT}。 */
    MixedBatchPolicy updateWithOptimisticLock(MixedBatchPolicy policy, long expectedVersion);
}
