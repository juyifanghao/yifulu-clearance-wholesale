package com.yifulu.market.domain.wholesale.adapter.repository;

/**
 * 批发域关系型仓储聚合入口（纯领域契约，零框架/SQL 依赖）。
 *
 * <p>覆盖批发供货（{@code WholesaleOffer}）与混批策略（{@code MixedBatchPolicy}），与 {@code catalog} 域保持单向边界隔离。
 */
public interface WholesaleRelationalRepository {
    WholesaleOfferRelationalRepository wholesaleOffers();

    MixedBatchPolicyRelationalRepository mixedBatchPolicies();
}
