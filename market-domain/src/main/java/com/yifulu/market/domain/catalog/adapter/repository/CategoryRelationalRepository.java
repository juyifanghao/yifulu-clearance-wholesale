package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.domain.catalog.model.aggregate.Category;
import java.util.List;
import java.util.Optional;

/** 受控商品类目关系型仓储接口（纯领域契约，零框架依赖）。 */
public interface CategoryRelationalRepository {
    /** 按类目编码精确查询（含适用场景子表）。 */
    Optional<Category> findByCode(String code);

    /** 查询全部已启用类目（按 sort_order ASC, code ASC 排序，含适用场景子表）。 */
    List<Category> listEnabled();

    /**
     * 幂等创建或按乐观锁版本号更新类目及其适用场景子表；
     * 若版本号不匹配或并发冲突则抛出 {@code VERSION_CONFLICT}。
     */
    Category upsertWithOptimisticLock(Category category, long expectedVersion);
}
