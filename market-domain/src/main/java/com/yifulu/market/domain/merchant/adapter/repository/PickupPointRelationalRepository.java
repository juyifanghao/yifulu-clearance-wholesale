package com.yifulu.market.domain.merchant.adapter.repository;

import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import java.util.Optional;

/**
 * 卖家自提网点（{@link PickupPoint}）关系型仓储端口。
 *
 * <p>通过 {@code (merchant_id, enabled, id)} 复合索引提供 O(pageSize) 稳定游标分页，
 * 并以 {@link #findByIdAndMerchantId(String, String)} 在数据访问层显式阻断跨商家混淆代理人越权。
 */
public interface PickupPointRelationalRepository {

    /** 按自提点主键查询（仅限内部已明确主键归属或平台视角使用）。 */
    Optional<PickupPoint> findById(String pickupPointId);

    /** 按自提点主键与所属商家 ID 联合查询，跨商家访问显式返回空结果。 */
    Optional<PickupPoint> findByIdAndMerchantId(String pickupPointId, String merchantId);

    /** 新增自提网点（要求初始版本为 0）。 */
    void insert(PickupPoint pickupPoint);

    /** 基于主键、所属商家与预期版本号执行乐观锁更新，冲突抛出 {@code VERSION_CONFLICT}。 */
    void updateWithOptimisticLock(PickupPoint pickupPoint, long expectedVersion);

    /**
     * 按商家游标分页查询已启用自提点（单次仅执行 1 条 SQL，命中 {@code ix_pickup_point_merchant_enabled}）。
     */
    KeysetPage<PickupPoint> listEnabledByMerchantKeyset(String merchantId, String afterId, int limit);

    /** 统计指定商家已启用自提点总数（命中 {@code ix_pickup_point_merchant_enabled} 覆盖索引）。 */
    long countEnabledByMerchant(String merchantId);
}
