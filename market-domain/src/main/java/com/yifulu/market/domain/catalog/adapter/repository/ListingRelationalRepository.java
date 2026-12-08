package com.yifulu.market.domain.catalog.adapter.repository;

import com.yifulu.market.domain.catalog.model.aggregate.Listing;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import java.util.List;
import java.util.Optional;

/** 商品挂牌与审核状态关系型仓储接口（纯领域契约，零框架依赖）。 */
public interface ListingRelationalRepository {
    /** 按挂牌主键精确查询。 */
    Optional<Listing> findById(String id);

    /** 按挂牌主键精确查询（含公开目录索引列与 spuId）。 */
    Optional<ListingCatalogEntry> findCatalogEntryById(String id);

    /** 新增挂牌主记录（同步落库 spu_id、category_code、title、min_price_cents）。 */
    Listing insert(Listing listing, ListingCatalogIndex catalogIndex);

    /** 按乐观锁版本号更新挂牌审核/发布状态；冲突抛出 {@code VERSION_CONFLICT}。 */
    Listing updateWithOptimisticLock(Listing listing, long expectedVersion);

    /** 按乐观锁版本号同步更新挂牌状态与目录索引列；冲突抛出 {@code VERSION_CONFLICT}。 */
    Listing updateWithOptimisticLock(Listing listing, ListingCatalogIndex catalogIndex, long expectedVersion);

    /** 商家视角按状态与可选场景分页查询挂牌（命中 ix_listing_merchant_state 复合索引）。 */
    List<ListingCatalogEntry> listByMerchantAndState(
            String merchantId,
            ListingState state,
            MarketScene scene,
            int limit,
            int offset);

    /** 平台审核视角按状态分页查询挂牌，支持 CLEARANCE / WHOLESALE 分场景过滤与全场景查询（scene 为 null）。 */
    List<ListingCatalogEntry> listForPlatformReview(
            ListingState state,
            MarketScene scene,
            int limit,
            int offset);

    /** 公开商城在售检索（仅返回 state='PUBLISHED' 且所属商家 ACTIVE 的商品，支持 spu_id 预留字段过滤）。 */
    List<ListingCatalogEntry> listPublishedCatalog(PublishedCatalogFilter filter);
}
