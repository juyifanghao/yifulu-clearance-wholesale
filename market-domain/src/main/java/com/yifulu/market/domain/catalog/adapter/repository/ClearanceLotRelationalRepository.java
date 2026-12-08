package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.domain.catalog.model.aggregate.ClearanceLot;
import java.util.Optional;

/** 清仓批次及其物理资产/公开图片子表关系型仓储接口（纯领域契约，零框架依赖）。 */
public interface ClearanceLotRelationalRepository {
    /** 按主键精确查询清仓批次（含资产清单与公开图片子表）。 */
    Optional<ClearanceLot> findById(String id);

    /** 按主键与归属商家 ID 联合查询，防止混淆代理人跨商家越权读写。 */
    Optional<ClearanceLot> findByIdAndMerchantId(String id, String merchantId);

    /** 新增清仓批次及关联资产与公开图片子表。 */
    ClearanceLot insert(ClearanceLot lot);

    /** 按乐观锁版本号更新清仓批次并原子刷新子表；冲突抛出 {@code VERSION_CONFLICT}。 */
    ClearanceLot updateWithOptimisticLock(ClearanceLot lot, long expectedVersion);
}
