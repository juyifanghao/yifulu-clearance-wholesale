package com.yifulu.market.infrastructure.mybatis.catalog;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogRelationalRepository;
import com.yifulu.market.domain.catalog.adapter.repository.CategoryRelationalRepository;
import com.yifulu.market.domain.catalog.adapter.repository.ClearanceLotRelationalRepository;
import com.yifulu.market.domain.catalog.adapter.repository.ListingRelationalRepository;
import com.yifulu.market.domain.wholesale.adapter.repository.MixedBatchPolicyRelationalRepository;
import com.yifulu.market.domain.wholesale.adapter.repository.WholesaleOfferRelationalRepository;
import com.yifulu.market.domain.wholesale.adapter.repository.WholesaleRelationalRepository;
import java.util.Objects;
import org.apache.ibatis.session.SqlSession;

/** 业务域 #3 商品目录与批发货源定义关系型 MyBatis 仓储聚合适配器。 */
public final class MyBatisCatalogRelationalRepository
        implements
            CatalogRelationalRepository,
            WholesaleRelationalRepository {
    private final CategoryRelationalRepository categories;
    private final ListingRelationalRepository listings;
    private final ClearanceLotRelationalRepository clearanceLots;
    private final WholesaleOfferRelationalRepository wholesaleOffers;
    private final MixedBatchPolicyRelationalRepository mixedBatchPolicies;

    public MyBatisCatalogRelationalRepository(SqlSession sqlSession) {
        Objects.requireNonNull(sqlSession, "sqlSession");
        this.categories = new MyBatisCategoryRelationalRepository(sqlSession);
        this.listings = new MyBatisListingRelationalRepository(sqlSession);
        this.clearanceLots = new MyBatisClearanceLotRelationalRepository(sqlSession);
        this.wholesaleOffers = new MyBatisWholesaleOfferRelationalRepository(sqlSession);
        this.mixedBatchPolicies = new MyBatisMixedBatchPolicyRelationalRepository(sqlSession);
    }

    @Override
    public CategoryRelationalRepository categories() {
        return categories;
    }

    @Override
    public ListingRelationalRepository listings() {
        return listings;
    }

    @Override
    public ClearanceLotRelationalRepository clearanceLots() {
        return clearanceLots;
    }

    @Override
    public WholesaleOfferRelationalRepository wholesaleOffers() {
        return wholesaleOffers;
    }

    @Override
    public MixedBatchPolicyRelationalRepository mixedBatchPolicies() {
        return mixedBatchPolicies;
    }
}
