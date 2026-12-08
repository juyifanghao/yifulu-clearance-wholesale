package com.yifulu.market.domain.catalog.adapter.repository;

/**
 * 商品目录域关系型仓储聚合入口（纯领域契约，零框架/SQL 依赖）。
 *
 * <p>覆盖受控类目（{@code Category}）、挂牌审核（{@code Listing}）与清仓批次（{@code ClearanceLot}）。
 */
public interface CatalogRelationalRepository {
    CategoryRelationalRepository categories();

    ListingRelationalRepository listings();

    ClearanceLotRelationalRepository clearanceLots();
}
