package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.identity.adapter.repository.AccessContextReadRepository;
import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型主引擎仓储门面实现（同时实现 {@link Repository}、{@link CatalogReadRepository} 与 {@link AccessContextReadRepository}）。
 *
 * <p>作为薄门面层，将 38 领域聚合 CRUD 与行锁委派给 O(1) {@link AggregateAdapterRegistry}，
 * 并将公开目录、经营看板及财务/代发对账 SQL 读模型分别委派给对应只读查询适配器。
 */
final class MyBatisRelationalRepository implements Repository, CatalogReadRepository, AccessContextReadRepository {
    private final SqlSession session;
    private final AggregateAdapterRegistry registry;
    private final IdentityMerchantAggregateAdapter identityMerchant;
    private final TradePaymentAggregateAdapter tradePayment;
    private final RelationalCatalogQueryAdapter catalogQueries;
    private final RelationalDashboardQueryAdapter dashboardQueries;
    private final RelationalReconciliationQueryAdapter reconciliationQueries;
    private final Clock clock;
    private final boolean writable;

    MyBatisRelationalRepository(
            SqlSession session,
            AggregateAdapterRegistry registry,
            IdentityMerchantAggregateAdapter identityMerchant,
            TradePaymentAggregateAdapter tradePayment,
            RelationalCatalogQueryAdapter catalogQueries,
            RelationalDashboardQueryAdapter dashboardQueries,
            RelationalReconciliationQueryAdapter reconciliationQueries,
            Clock clock,
            boolean writable) {
        this.session = Objects.requireNonNull(session, "session");
        this.registry = Objects.requireNonNull(registry, "registry");
        this.identityMerchant = Objects.requireNonNull(identityMerchant, "identityMerchant");
        this.tradePayment = Objects.requireNonNull(tradePayment, "tradePayment");
        this.catalogQueries = Objects.requireNonNull(catalogQueries, "catalogQueries");
        this.dashboardQueries = Objects.requireNonNull(dashboardQueries, "dashboardQueries");
        this.reconciliationQueries = Objects.requireNonNull(reconciliationQueries, "reconciliationQueries");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.writable = writable;
    }

    @Override
    public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
        return registry.find(session, type, id);
    }

    @Override
    public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
        requireWritable();
        return registry.findForUpdate(session, type, id);
    }

    @Override
    public <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
        return registry.findAllByIds(session, type, ids);
    }

    @Override
    public void save(Aggregate aggregate, long expectedVersion) {
        requireWritable();
        registry.save(session, aggregate, expectedVersion);
    }

    @Override
    public void claim(String namespace, String key, String ownerId) {
        requireWritable();
        tradePayment.uniqueClaims().acquire(namespace, key, ownerId, clock.instant());
    }

    @Override
    public void releaseClaim(String namespace, String key, String ownerId) {
        requireWritable();
        tradePayment.uniqueClaims().releaseByPrimaryKey(namespace, key, ownerId);
    }

    @Override
    public Optional<String> claimOwner(String namespace, String key) {
        return tradePayment.uniqueClaims().findOwner(namespace, key);
    }

    @Override
    public <T extends Aggregate> List<T> query(Class<T> type, Query query) {
        return catalogQueries.query(session, type, query);
    }

    @Override
    public <T extends Aggregate> List<T> queryNewest(Class<T> type, Query query) {
        return queryNewestPage(type, query).items();
    }

    @Override
    public <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Query query) {
        return catalogQueries.queryNewestPage(session, type, query);
    }

    @Override
    public <T extends Aggregate> Map<String, Long> countByMerchant(
            Class<T> type, Set<String> merchantIds, String state) {
        return dashboardQueries.countByMerchant(session, type, merchantIds, state);
    }

    @Override
    public <T extends Aggregate> Map<String, Long> countByState(Class<T> type, String merchantId) {
        return dashboardQueries.countByState(session, type, merchantId);
    }

    @Override
    public List<String> searchCatalogIds(CatalogQuery catalogQuery) {
        return catalogQueries.searchCatalogIds(session, catalogQuery);
    }

    @Override
    public Optional<TradeDashboardSummary> summarizeTradeDashboard(
            String merchantId,
            Instant windowStart,
            Instant windowEnd,
            boolean includeOrders,
            boolean includePendingShipments,
            boolean includeFinance) {
        return dashboardQueries.summarizeTradeDashboard(
                session, merchantId, windowStart, windowEnd, includeOrders, includePendingShipments, includeFinance);
    }

    @Override
    public Optional<CatalogDashboardSummary> summarizeCatalogDashboard(String merchantId, Instant activeAt) {
        return dashboardQueries.summarizeCatalogDashboard(session, merchantId, activeAt);
    }

    @Override
    public Optional<List<String>> findSucceededPaymentIdsInWindow(
            String merchantId, Instant periodStart, Instant periodEnd) {
        return reconciliationQueries.findSucceededPaymentIdsInWindow(session, merchantId, periodStart, periodEnd);
    }

    @Override
    public Optional<List<String>> findSucceededRefundIdsForReconciliation(
            String merchantId, Instant periodStart, Instant periodEnd, Set<String> exceptionOrderIds) {
        return reconciliationQueries.findSucceededRefundIdsForReconciliation(
                session, merchantId, periodStart, periodEnd, exceptionOrderIds);
    }

    @Override
    public Optional<AccessContext> findAccessContext(String userId) {
        RelationalAccessContext context = identityMerchant.loadAccessContext(userId)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
        return Optional.of(context.toAccessContext());
    }

    @Override
    public Optional<Set<String>> findActiveSupplierIdsByUser(String userId) {
        return Optional.of(identityMerchant.findActiveSupplierIdsByUser(session, userId));
    }

    @Override
    public <T extends Aggregate> Optional<NewestPage<T>> queryNewestPageByOrderId(
            Class<T> type, String orderId, Query query) {
        return catalogQueries.queryNewestPageByOrderId(session, type, orderId, query);
    }

    @Override
    public <T extends Aggregate> Optional<NewestPage<T>> queryNewestPageBySuppliers(
            Class<T> type, Set<String> supplierIds, String orderId, String state, String afterId, int limit) {
        return reconciliationQueries.queryNewestPageBySuppliers(
                session, type, supplierIds, orderId, state, afterId, limit);
    }

    @Override
    public <T extends Aggregate> Optional<List<T>> findDropshipByOrderIds(
            Class<T> type, String merchantId, Collection<String> orderIds) {
        return reconciliationQueries.findDropshipByOrderIds(session, type, merchantId, orderIds);
    }

    @Override
    public Optional<Long> countActionablePendingQuotes(String merchantId, Instant activeAt) {
        return dashboardQueries.countActionablePendingQuotes(session, merchantId, activeAt);
    }

    private void requireWritable() {
        if (!writable) {
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        }
    }
}
