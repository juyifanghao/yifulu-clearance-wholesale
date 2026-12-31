package com.yifulu.market.infrastructure.mybatis.tx;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.invoice.model.aggregate.InvoiceRequest;
import com.yifulu.market.domain.inventory.model.aggregate.InventoryItem;
import com.yifulu.market.domain.payment.model.aggregate.PaymentOrder;
import com.yifulu.market.domain.payment.model.aggregate.PaymentVoucher;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.infrastructure.adapter.repository.BatchInventoryMovementRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.MyBatisInventoryItemRelationalRepository;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.ClearanceLotMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.mapper.WholesaleOfferMapper;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryAdapter;
import com.yifulu.market.infrastructure.mybatis.fulfillment.AfterSalesCaseMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.ShipmentMapper;
import com.yifulu.market.infrastructure.mybatis.fulfillment.WechatShippingSyncMapper;
import com.yifulu.market.infrastructure.mybatis.operations.CommandReceiptMapper;
import com.yifulu.market.infrastructure.mybatis.operations.query.DashboardQueryAdapter;
import com.yifulu.market.infrastructure.mybatis.operations.query.ReconciliationQueryAdapter;
import com.yifulu.market.infrastructure.mybatis.payment.PaymentOrderMapper;
import com.yifulu.market.infrastructure.mybatis.payment.RefundOrderMapper;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型事务内仓储门面实现（同时实现 {@link Repository} 与 {@link CatalogReadRepository}）。
 *
 * <p>作为薄门面层，将 27 个现役领域聚合 CRUD、原生唯一键点查、P0-4 自提码 O(1) 复合索引点查与行锁委派给
 * {@link AggregateAdapterRegistry} 及子域适配器，并将公开目录、经营看板及财务/代发对账 SQL 读模型
 * 分别委派给对应子域 {@code query/} 读模型适配器。
 */
final class MyBatisRelationalRepository implements Repository, CatalogReadRepository, BatchInventoryMovementRepository {
    private static final int LOOKUP_BATCH_SIZE = 500;

    private final SqlSession session;
    private final AggregateAdapterRegistry registry;
    private final IdentityMerchantAggregateAdapter identityMerchant;
    private final TradePaymentAggregateAdapter tradePayment;
    private final FulfillmentInvoiceAggregateAdapter fulfillmentInvoice;
    private final CatalogQueryAdapter catalogQueries;
    private final DashboardQueryAdapter dashboardQueries;
    private final ReconciliationQueryAdapter reconciliationQueries;
    private final RelationalBatchHydrator batchHydrator;
    private final boolean writable;

    MyBatisRelationalRepository(
            SqlSession session,
            AggregateAdapterRegistry registry,
            IdentityMerchantAggregateAdapter identityMerchant,
            TradePaymentAggregateAdapter tradePayment,
            FulfillmentInvoiceAggregateAdapter fulfillmentInvoice,
            CatalogQueryAdapter catalogQueries,
            DashboardQueryAdapter dashboardQueries,
            ReconciliationQueryAdapter reconciliationQueries,
            RelationalBatchHydrator batchHydrator,
            boolean writable) {
        this.session = Objects.requireNonNull(session, "session");
        this.registry = Objects.requireNonNull(registry, "registry");
        this.identityMerchant = Objects.requireNonNull(identityMerchant, "identityMerchant");
        this.tradePayment = Objects.requireNonNull(tradePayment, "tradePayment");
        this.fulfillmentInvoice = Objects.requireNonNull(fulfillmentInvoice, "fulfillmentInvoice");
        this.catalogQueries = Objects.requireNonNull(catalogQueries, "catalogQueries");
        this.dashboardQueries = Objects.requireNonNull(dashboardQueries, "dashboardQueries");
        this.reconciliationQueries = Objects.requireNonNull(reconciliationQueries, "reconciliationQueries");
        this.batchHydrator = Objects.requireNonNull(batchHydrator, "batchHydrator");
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
    public List<InventoryItem> findInventoryItemsByIdsForUpdate(List<String> stockIds) {
        requireWritable();
        return new MyBatisInventoryItemRelationalRepository(session).findByIdsForUpdate(stockIds);
    }

    @Override
    public void updateInventoryItemsOptimisticBatch(List<OptimisticInventoryUpdate> updates) {
        requireWritable();
        new MyBatisInventoryItemRelationalRepository(session).updateBatchWithOptimisticLock(updates);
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
    public Optional<String> findUserIdByPhone(String phone) {
        return identityMerchant.findUserIdByPhone(session, phone);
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
        return fulfillmentInvoice.findDispatchIdByOrderAndSupplier(session, orderId, supplierId);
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
    public <T extends Aggregate> Map<String, Long> countByStates(
            Class<T> type, String merchantId, Set<String> states) {
        return dashboardQueries.countByStates(session, type, merchantId, states);
    }

    @Override
    public Optional<PlatformInvoiceQueueSummary> summarizePlatformInvoiceQueues() {
        return dashboardQueries.summarizePlatformInvoiceQueues(session);
    }

    @Override
    public Optional<Long> countUnresolvedReconciliationMismatches() {
        return dashboardQueries.countUnresolvedReconciliationMismatches(session);
    }

    @Override
    public List<String> searchCatalogIds(CatalogQuery catalogQuery) {
        return catalogQueries.searchCatalogIds(session, catalogQuery);
    }

    @Override
    public List<CatalogCandidate> searchCatalogCandidates(CatalogQuery catalogQuery) {
        return catalogQueries.searchCatalogCandidates(session, catalogQuery);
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
    public Optional<BuyerDashboardSummary> summarizeBuyerDashboard(
            String buyerId, Instant windowStart, Instant activeAt) {
        return dashboardQueries.summarizeBuyerDashboard(session, buyerId, windowStart, activeAt);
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
    public Optional<Set<String>> findExceptionalOrderIds(Collection<String> orderIds, boolean historical) {
        return reconciliationQueries.findExceptionalOrderIds(session, orderIds, historical);
    }

    @Override
    public Optional<List<FulfillmentDispatch>> findDispatchesInWindow(
            String merchantId, String supplierId, Instant from, Instant to) {
        List<String> dispatchIds = reconciliationQueries.findDispatchIdsInWindow(
                session, merchantId, supplierId, from, to);
        if (dispatchIds.isEmpty()) {
            return Optional.of(List.of());
        }
        var dispatches = new ArrayList<FulfillmentDispatch>(dispatchIds.size());
        for (int start = 0; start < dispatchIds.size(); start += LOOKUP_BATCH_SIZE) {
            List<String> chunk = dispatchIds.subList(start, Math.min(start + LOOKUP_BATCH_SIZE, dispatchIds.size()));
            dispatches.addAll(registry.findAllByIds(session, FulfillmentDispatch.class, chunk).values());
        }
        return Optional.of(List.copyOf(dispatches));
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
    public List<Shipment> findShipmentsByOrderIds(String ownerId, Collection<String> orderIds) {
        return batchHydrator.findShipmentsByOrderIds(session, ownerId, orderIds);
    }

    @Override
    public List<PaymentOrder> findPaymentOrdersByOrderIds(String ownerId, Collection<String> orderIds) {
        return batchHydrator.findPaymentOrdersByOrderIds(session, ownerId, orderIds);
    }

    @Override
    public List<PaymentVoucher> findPaymentVouchersByPaymentIds(String ownerId, Collection<String> paymentIds) {
        return batchHydrator.findPaymentVouchersByPaymentIds(session, ownerId, paymentIds);
    }

    @Override
    public List<InvoiceRequest> findInvoiceRequestsByOrderIds(String ownerId, Collection<String> orderIds) {
        return batchHydrator.findInvoiceRequestsByOrderIds(session, ownerId, orderIds);
    }

    @Override
    public Optional<Long> countActionablePendingQuotes(String merchantId, Instant activeAt) {
        return dashboardQueries.countActionablePendingQuotes(session, merchantId, activeAt);
    }

    @Override
    public Optional<Long> countActionablePendingAppointments(String merchantId, Instant activeAt) {
        return dashboardQueries.countActionablePendingAppointments(session, merchantId, activeAt);
    }

    @Override
    public List<String> findDueTradeOrderIds(String state, Instant now, Instant afterTime, String afterId, int limit) {
        Objects.requireNonNull(state, "state");
        Objects.requireNonNull(now, "now");
        int bound = requirePositiveLimit(limit);
        return List.copyOf(session.getMapper(TradeOrderMapper.class).selectDueIdsByState(
                state.strip(), toUtcDateTime(now), toNullableUtc(afterTime), afterId == null ? "" : afterId, bound));
    }

    @Override
    public List<String> findDueAfterSalesCaseIds(
            String state, Instant now, Instant afterTime, String afterId, int limit) {
        Objects.requireNonNull(state, "state");
        Objects.requireNonNull(now, "now");
        int bound = requirePositiveLimit(limit);
        return List.copyOf(session.getMapper(AfterSalesCaseMapper.class).selectDueTimeoutIds(
                state.strip(), toUtcDateTime(now), toNullableUtc(afterTime), afterId == null ? "" : afterId, bound));
    }

    @Override
    public List<String> findDueExpressAutoConfirmShipmentIds(
            String state, Instant shippedBefore, Instant afterTime, String afterId, int limit) {
        Objects.requireNonNull(state, "state");
        Objects.requireNonNull(shippedBefore, "shippedBefore");
        int bound = requirePositiveLimit(limit);
        return List.copyOf(session.getMapper(ShipmentMapper.class).selectDueExpressAutoConfirmIds(
                state.strip(), toUtcDateTime(shippedBefore), toNullableUtc(afterTime),
                afterId == null ? "" : afterId, bound));
    }

    @Override
    public List<String> findDueReadyPickupShipmentIds(Instant now, Instant afterTime, String afterId, int limit) {
        Objects.requireNonNull(now, "now");
        int bound = requirePositiveLimit(limit);
        return List.copyOf(session.getMapper(ShipmentMapper.class).selectDueReadyPickupIds(
                toUtcDateTime(now), toNullableUtc(afterTime), afterId == null ? "" : afterId, bound));
    }

    @Override
    public List<String> findDueWechatShippingSyncIds(
            String state, Instant now, Instant afterTime, String afterId, int limit) {
        Objects.requireNonNull(state, "state");
        Objects.requireNonNull(now, "now");
        int bound = requirePositiveLimit(limit);
        return List.copyOf(session.getMapper(WechatShippingSyncMapper.class).selectDueIds(
                state.strip(), toUtcDateTime(now), toNullableUtc(afterTime), afterId == null ? "" : afterId, bound));
    }

    @Override
    public List<String> findPaymentOrderIdsByChannelAndState(
            String channel, String state, String afterId, int limit) {
        Objects.requireNonNull(channel, "channel");
        Objects.requireNonNull(state, "state");
        int bound = requirePositiveLimit(limit);
        String cursor = afterId == null ? "" : afterId;
        return List.copyOf(session.getMapper(PaymentOrderMapper.class)
                .selectIdsByChannelAndState(channel.strip(), state.strip(), cursor, bound));
    }

    @Override
    public List<String> findRefundOrderIdsByPaymentChannelAndState(
            String channel, String state, String afterId, int limit) {
        Objects.requireNonNull(channel, "channel");
        Objects.requireNonNull(state, "state");
        int bound = requirePositiveLimit(limit);
        String cursor = afterId == null ? "" : afterId;
        return List.copyOf(session.getMapper(RefundOrderMapper.class)
                .selectIdsByPaymentChannelAndState(channel.strip(), state.strip(), cursor, bound));
    }

    @Override
    public int countRefundOrdersByPaymentChannelAndState(String channel, String state) {
        Objects.requireNonNull(channel, "channel");
        Objects.requireNonNull(state, "state");
        return session.getMapper(RefundOrderMapper.class)
                .countByPaymentChannelAndState(channel.strip(), state.strip());
    }

    @Override
    public Optional<String> findOrderIdByOwnerAndPreviewId(String ownerId, String previewId) {
        if (ownerId == null || ownerId.isBlank() || previewId == null || previewId.isBlank()) {
            return Optional.empty();
        }
        String found = session.getMapper(TradeOrderMapper.class)
                .selectIdByOwnerAndPreviewId(ownerId.strip(), previewId.strip());
        return Optional.ofNullable(found);
    }

    @Override
    public List<com.yifulu.market.domain.trade.model.aggregate.TradeOrder> findOrdersByReceiverPhone(
            String normalizedPhone, int limit) {
        if (normalizedPhone == null || normalizedPhone.isBlank()) {
            return List.of();
        }
        return tradePayment.findOrdersByReceiverPhone(normalizedPhone.strip(), requirePositiveLimit(limit));
    }

    @Override
    public Optional<FrequentPurchasePageSummary> summarizeFrequentPurchases(
            String buyerUserId, String sceneOrNull, int limit) {
        return tradePayment.summarizeFrequentPurchases(session, buyerUserId, sceneOrNull, requirePositiveLimit(limit));
    }

    @Override
    public boolean hasAnyOrderForListing(String listingId) {
        if (listingId == null || listingId.isBlank()) {
            return false;
        }
        return session.getMapper(TradeOrderMapper.class)
                .selectAnyOrderIdByListingId(listingId.strip()) != null;
    }

    @Override
    public Set<String> findExistingNormalizedWholesaleSkus(String merchantId, Collection<String> normalizedSkus) {
        if (merchantId == null || merchantId.isBlank()) {
            return Set.of();
        }
        List<String> cleaned = normalizeLookupCodes(normalizedSkus);
        if (cleaned.isEmpty()) {
            return Set.of();
        }
        String normalizedMerchantId = merchantId.strip();
        WholesaleOfferMapper mapper = session.getMapper(WholesaleOfferMapper.class);
        return queryExistingCodesInBatches(
                cleaned, batch -> mapper.selectExistingNormalizedSkus(normalizedMerchantId, batch));
    }

    @Override
    public Set<String> findExistingNormalizedClearanceAssetRefs(
            String merchantId, Collection<String> normalizedAssetRefs) {
        if (merchantId == null || merchantId.isBlank()) {
            return Set.of();
        }
        List<String> cleaned = normalizeLookupCodes(normalizedAssetRefs);
        if (cleaned.isEmpty()) {
            return Set.of();
        }
        String normalizedMerchantId = merchantId.strip();
        ClearanceLotMapper mapper = session.getMapper(ClearanceLotMapper.class);
        return queryExistingCodesInBatches(
                cleaned, batch -> mapper.selectExistingNormalizedAssetRefs(normalizedMerchantId, batch));
    }

    @Override
    public int deleteCommandReceiptsCreatedBefore(Instant cutoff, int limit) {
        requireWritable();
        Objects.requireNonNull(cutoff, "cutoff");
        int bound = requirePositiveLimit(limit);
        return session.getMapper(CommandReceiptMapper.class)
                .deleteCreatedBefore(toUtcDateTime(cutoff), bound);
    }

    private static List<String> normalizeLookupCodes(Collection<String> rawCodes) {
        if (rawCodes == null || rawCodes.isEmpty()) {
            return List.of();
        }
        var cleaned = new LinkedHashSet<String>(rawCodes.size());
        for (String code : rawCodes) {
            if (code != null && !code.isBlank()) {
                cleaned.add(code.strip().toUpperCase(Locale.ROOT));
            }
        }
        return cleaned.isEmpty() ? List.of() : List.copyOf(cleaned);
    }

    private static Set<String> queryExistingCodesInBatches(
            List<String> cleanedCodes,
            Function<List<String>, List<String>> fetcher) {
        var existing = new LinkedHashSet<String>();
        for (int start = 0; start < cleanedCodes.size(); start += LOOKUP_BATCH_SIZE) {
            int end = Math.min(start + LOOKUP_BATCH_SIZE, cleanedCodes.size());
            List<String> batch = (start == 0 && end == cleanedCodes.size())
                    ? cleanedCodes
                    : cleanedCodes.subList(start, end);
            List<String> found = fetcher.apply(batch);
            if (found != null) {
                for (String code : found) {
                    if (code != null && !code.isBlank()) {
                        existing.add(code.strip().toUpperCase(Locale.ROOT));
                    }
                }
            }
        }
        return existing.isEmpty() ? Set.of() : Set.copyOf(existing);
    }

    private static int requirePositiveLimit(int limit) {
        if (limit < 1 || limit > 10_000) {
            throw new IllegalArgumentException("limit must be in [1, 10000]");
        }
        return limit;
    }

    private static LocalDateTime toUtcDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    private static LocalDateTime toNullableUtc(Instant instant) {
        return instant == null ? null : toUtcDateTime(instant);
    }

    private void requireWritable() {
        if (!writable) {
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        }
    }
}
