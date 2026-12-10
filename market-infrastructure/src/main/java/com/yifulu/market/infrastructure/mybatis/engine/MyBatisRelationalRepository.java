package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型主引擎仓储门面实现（同时实现 {@link Repository} 与 {@link CatalogReadRepository}）。
 *
 * <p>作为薄门面层，将 27 个现役领域聚合 CRUD、原生唯一键点查、P0-4 自提码 O(1) 复合索引点查与行锁委派给
 * {@link AggregateAdapterRegistry} 及子域适配器，并将公开目录、经营看板及财务/代发对账 SQL 读模型
 * 分别委派给对应只读查询适配器。
 */
final class MyBatisRelationalRepository implements Repository, CatalogReadRepository {
    private final SqlSession session;
    private final AggregateAdapterRegistry registry;
    private final IdentityMerchantAggregateAdapter identityMerchant;
    private final TradePaymentAggregateAdapter tradePayment;
    private final FulfillmentInvoiceAggregateAdapter fulfillmentInvoice;
    private final RelationalCatalogQueryAdapter catalogQueries;
    private final RelationalDashboardQueryAdapter dashboardQueries;
    private final RelationalReconciliationQueryAdapter reconciliationQueries;
    private final boolean writable;

    MyBatisRelationalRepository(
            SqlSession session,
            AggregateAdapterRegistry registry,
            IdentityMerchantAggregateAdapter identityMerchant,
            TradePaymentAggregateAdapter tradePayment,
            FulfillmentInvoiceAggregateAdapter fulfillmentInvoice,
            RelationalCatalogQueryAdapter catalogQueries,
            RelationalDashboardQueryAdapter dashboardQueries,
            RelationalReconciliationQueryAdapter reconciliationQueries,
            boolean writable) {
        this.session = Objects.requireNonNull(session, "session");
        this.registry = Objects.requireNonNull(registry, "registry");
        this.identityMerchant = Objects.requireNonNull(identityMerchant, "identityMerchant");
        this.tradePayment = Objects.requireNonNull(tradePayment, "tradePayment");
        this.fulfillmentInvoice = Objects.requireNonNull(fulfillmentInvoice, "fulfillmentInvoice");
        this.catalogQueries = Objects.requireNonNull(catalogQueries, "catalogQueries");
        this.dashboardQueries = Objects.requireNonNull(dashboardQueries, "dashboardQueries");
        this.reconciliationQueries = Objects.requireNonNull(reconciliationQueries, "reconciliationQueries");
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
    public Optional<String> findUserIdByLogin(String normalizedLogin) {
        return identityMerchant.findUserIdByLogin(session, normalizedLogin);
    }

    @Override
    public Optional<String> findUserIdByOpenId(String openId) {
        return identityMerchant.findUserIdByOpenId(session, openId);
    }

    @Override
    public Optional<String> findPaymentOrderIdByWxOutTradeNo(String outTradeNo) {
        return tradePayment.findPaymentOrderIdByWxOutTradeNo(session, outTradeNo);
    }

    @Override
    public Optional<String> findPaymentOrderIdByProviderClaimKey(String providerClaimKey) {
        return tradePayment.findPaymentOrderIdByProviderClaimKey(session, providerClaimKey);
    }

    @Override
    public Optional<String> findRefundOrderIdByWxOutRefundNo(String outRefundNo) {
        return tradePayment.findRefundOrderIdByWxOutRefundNo(session, outRefundNo);
    }

    @Override
    public Optional<String> findRefundOrderIdByProviderClaimKey(String providerClaimKey) {
        return tradePayment.findRefundOrderIdByProviderClaimKey(session, providerClaimKey);
    }

    @Override
    public Optional<String> findDispatchIdByOrderAndSupplier(String orderId, String supplierId) {
        return fulfillmentInvoice.findDispatchIdByOrderAndSupplier(orderId, supplierId);
    }

    @Override
    public Optional<String> findInvoiceRequestIdByDocumentNo(String documentNo) {
        return fulfillmentInvoice.findInvoiceRequestIdByDocumentNo(session, documentNo);
    }

    @Override
    public Optional<String> findInvoiceRequestIdByDocumentEvidence(String evidenceId, String fileSha256) {
        return fulfillmentInvoice.findInvoiceRequestIdByDocumentEvidence(session, evidenceId, fileSha256);
    }

    @Override
    public Optional<Shipment> findReadyPickupByCodeHash(String merchantId, String pickupCodeHash) {
        return fulfillmentInvoice.findReadyPickupByCodeHash(merchantId, pickupCodeHash);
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
