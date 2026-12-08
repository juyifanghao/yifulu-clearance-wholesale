package com.yifulu.market.infrastructure.mybatis.engine;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository;
import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.identity.adapter.repository.AccessContextReadRepository;
import com.yifulu.market.domain.identity.adapter.repository.RelationalAccessContext;
import com.yifulu.market.domain.identity.model.valobj.AccessContext;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.infrastructure.mybatis.identity.ActiveSupplierAccessRow;
import com.yifulu.market.infrastructure.mybatis.identity.RbacMapper;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型主引擎仓储桥接实现（同时实现 {@link Repository}、{@link CatalogReadRepository} 与 {@link AccessContextReadRepository}）。
 *
 * <p>全部读写、行锁、分页游标、唯一占位、公开目录检索、经营看板与窗口对账均在当前事务绑定的单个
 * {@link SqlSession} 内直接操作 V1–V5 61 张关系表，彻底脱离 {@code aggregate_snapshot}。
 */
final class MyBatisRelationalRepository implements Repository, CatalogReadRepository, AccessContextReadRepository {
    private static final int BATCH_CHUNK_SIZE = 200;

    private final SqlSession session;
    private final RelationalAggregateRouter router;
    private final boolean writable;

    MyBatisRelationalRepository(SqlSession session, RelationalAggregateRouter router, boolean writable) {
        this.session = Objects.requireNonNull(session, "session");
        this.router = Objects.requireNonNull(router, "router");
        this.writable = writable;
    }

    @Override
    public <T extends Aggregate> Optional<T> find(Class<T> type, String id) {
        return router.find(session, type, id);
    }

    @Override
    public <T extends Aggregate> Optional<T> findForUpdate(Class<T> type, String id) {
        if (!writable) {
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        }
        return router.findForUpdate(session, type, id);
    }

    @Override
    public <T extends Aggregate> Map<String, T> findAll(Class<T> type, Collection<String> ids) {
        return router.findAllByIds(session, type, ids);
    }

    @Override
    public void save(Aggregate aggregate, long expectedVersion) {
        if (!writable) {
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        }
        router.save(session, aggregate, expectedVersion);
    }

    @Override
    public void claim(String namespace, String key, String ownerId) {
        if (!writable) {
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        }
        router.uniqueClaims().acquire(namespace, key, ownerId, router.clock().instant());
    }

    @Override
    public void releaseClaim(String namespace, String key, String ownerId) {
        if (!writable) {
            throw new UnsupportedOperationException("READ_ONLY_TRANSACTION");
        }
        router.uniqueClaims().releaseByPrimaryKey(namespace, key, ownerId);
    }

    @Override
    public Optional<String> claimOwner(String namespace, String key) {
        return router.uniqueClaims().findOwner(namespace, key);
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> List<T> query(Class<T> type, Query query) {
        Objects.requireNonNull(query, "query");
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (table.isStaticallyEmptyFilter(query.ownerId(), query.merchantId(), query.state())) {
            return List.of();
        }
        String afterId = query.afterId() == null ? "" : query.afterId();
        if (type == PickupPoint.class
                && query.ownerId() == null
                && query.merchantId() != null
                && "ACTIVE".equals(query.state())) {
            return (List<T>) router.listEnabledPickupPointsPage(session, query.merchantId(), afterId, query.limit());
        }
        List<String> ids = session.getMapper(RelationalEngineQueryMapper.class).selectAggregateIdsByFilter(
                table, query.ownerId(), query.merchantId(), query.state(), afterId, query.limit());
        if (ids.isEmpty()) {
            return List.of();
        }
        return hydrateOrderedList(type, ids);
    }

    @Override
    public <T extends Aggregate> List<T> queryNewest(Class<T> type, Query query) {
        return queryNewestPage(type, query).items();
    }

    @Override
    public <T extends Aggregate> NewestPage<T> queryNewestPage(Class<T> type, Query query) {
        Objects.requireNonNull(query, "query");
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (table.isStaticallyEmptyFilter(query.ownerId(), query.merchantId(), query.state())) {
            return new NewestPage<>(List.of(), null);
        }
        CompositeCursor cursor = null;
        if (query.afterId() != null) {
            cursor = resolveNewestCursor(table, query).orElse(null);
            if (cursor == null) {
                return new NewestPage<>(List.of(), null);
            }
        }
        LocalDateTime cursorTime = cursor == null ? null : fromEpochMillis(cursor.updatedAtMs());
        String cursorId = cursor == null ? null : cursor.aggregateId();
        List<KeyTimestampRow> keyRows = session.getMapper(RelationalEngineQueryMapper.class)
                .selectAggregateNewestKeysByFilter(
                        table,
                        query.ownerId(),
                        query.merchantId(),
                        query.state(),
                        cursor != null,
                        cursorTime,
                        cursorId,
                        query.limit());
        return hydrateNewestPage(type, keyRows, query.limit());
    }

    @Override
    public <T extends Aggregate> Map<String, Long> countByMerchant(
            Class<T> type, Set<String> merchantIds, String state) {
        Objects.requireNonNull(state, "state");
        if (merchantIds == null || merchantIds.isEmpty()) {
            return Map.of();
        }
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (table.merchantColumn() == null || table.isStaticallyEmptyFilter(null, null, state)) {
            return Map.of();
        }
        List<String> merchantList = List.copyOf(merchantIds);
        var counts = new HashMap<String, Long>();
        RelationalEngineQueryMapper mapper = session.getMapper(RelationalEngineQueryMapper.class);
        for (int start = 0; start < merchantList.size(); start += BATCH_CHUNK_SIZE) {
            List<String> chunk = merchantList.subList(start, Math.min(start + BATCH_CHUNK_SIZE, merchantList.size()));
            for (MerchantCountRow row : mapper.countByMerchantFiltered(table, chunk, state)) {
                if (row.rowCount() != 0L) {
                    counts.put(row.merchantId(), row.rowCount());
                }
            }
        }
        return Map.copyOf(counts);
    }

    @Override
    public <T extends Aggregate> Map<String, Long> countByState(Class<T> type, String merchantId) {
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (table.isStaticallyEmptyFilter(null, merchantId, null)) {
            return Map.of();
        }
        List<StateCountRow> rows = session.getMapper(RelationalEngineQueryMapper.class)
                .countByStateFiltered(table, merchantId);
        var counts = new HashMap<String, Long>(rows.size());
        for (StateCountRow row : rows) {
            counts.put(row.stateKey() == null ? "" : row.stateKey(), row.rowCount());
        }
        return Map.copyOf(counts);
    }

    @Override
    public List<String> searchCatalogIds(CatalogQuery catalogQuery) {
        Objects.requireNonNull(catalogQuery, "catalogQuery");
        LocalDateTime activeAtUtc = toUtcDateTime(catalogQuery.activeAt());
        String keywordLike = catalogQuery.keyword() == null ? null : escapeLikeKeyword(catalogQuery.keyword());
        String afterId = catalogQuery.afterId() == null ? "" : catalogQuery.afterId();
        return session.getMapper(RelationalEngineQueryMapper.class).searchCatalogIds(
                activeAtUtc,
                catalogQuery.scene(),
                catalogQuery.category(),
                catalogQuery.merchantId(),
                catalogQuery.spuId(),
                catalogQuery.saleMode(),
                keywordLike,
                afterId,
                catalogQuery.limit());
    }

    @Override
    public Optional<TradeDashboardSummary> summarizeTradeDashboard(
            String merchantId,
            Instant windowStart,
            Instant windowEnd,
            boolean includeOrders,
            boolean includePendingShipments,
            boolean includeFinance) {
        RelationalEngineQueryMapper mapper = session.getMapper(RelationalEngineQueryMapper.class);
        LocalDateTime startUtc = toUtcDateTime(windowStart);
        LocalDateTime endUtc = toUtcDateTime(windowEnd);

        long ordersCreated = 0L;
        var ordersByState = new TreeMap<String, Long>();
        if (includeOrders) {
            ordersCreated = merchantId == null
                    ? mapper.countOrdersCreatedPlatform(startUtc, endUtc)
                    : mapper.countOrdersCreatedByMerchant(merchantId, startUtc, endUtc);
            List<StateCountRow> stateRows = merchantId == null
                    ? mapper.countOrdersByStatePlatform()
                    : mapper.countOrdersByStateByMerchant(merchantId);
            for (StateCountRow row : stateRows) {
                if (row.rowCount() > 0L) {
                    ordersByState.put(row.stateKey(), row.rowCount());
                }
            }
        }
        long pendingShipments = 0L;
        if (includePendingShipments) {
            pendingShipments = merchantId == null
                    ? mapper.countPendingShipmentsPlatform()
                    : mapper.countPendingShipmentsByMerchant(merchantId);
        }
        return Optional.of(buildTradeDashboardSummary(
                mapper, merchantId, startUtc, endUtc, ordersCreated, ordersByState, pendingShipments, includeFinance));
    }

    @Override
    public Optional<CatalogDashboardSummary> summarizeCatalogDashboard(String merchantId, Instant activeAt) {
        RelationalEngineQueryMapper mapper = session.getMapper(RelationalEngineQueryMapper.class);
        LocalDateTime activeAtUtc = toUtcDateTime(activeAt);
        List<CatalogSceneStateRow> rows = merchantId == null
                ? mapper.selectCatalogDashboardPlatform(activeAtUtc)
                : mapper.selectCatalogDashboardByMerchant(merchantId, activeAtUtc);
        long pendingClearance = 0L;
        long publishedClearance = 0L;
        long suspendedClearance = 0L;
        long pendingWholesale = 0L;
        long publishedWholesale = 0L;
        long suspendedWholesale = 0L;
        for (CatalogSceneStateRow row : rows) {
            if (MarketScene.CLEARANCE.name().equals(row.scene())) {
                pendingClearance = addIfState(pendingClearance, row.state(), ListingState.PENDING_REVIEW,
                        row.totalCount());
                publishedClearance = addIfState(publishedClearance, row.state(), ListingState.PUBLISHED,
                        row.activeCount());
                suspendedClearance = addIfState(suspendedClearance, row.state(), ListingState.SUSPENDED,
                        row.totalCount());
            } else if (MarketScene.WHOLESALE.name().equals(row.scene())) {
                pendingWholesale = addIfState(pendingWholesale, row.state(), ListingState.PENDING_REVIEW,
                        row.totalCount());
                publishedWholesale = addIfState(publishedWholesale, row.state(), ListingState.PUBLISHED,
                        row.totalCount());
                suspendedWholesale = addIfState(suspendedWholesale, row.state(), ListingState.SUSPENDED,
                        row.totalCount());
            }
        }
        Long lowStockItems = merchantId == null ? null : mapper.countMerchantLowStockItems(merchantId);
        return Optional.of(new CatalogDashboardSummary(
                pendingClearance,
                publishedClearance,
                suspendedClearance,
                pendingWholesale,
                publishedWholesale,
                suspendedWholesale,
                lowStockItems));
    }

    @Override
    public Optional<List<String>> findSucceededPaymentIdsInWindow(
            String merchantId, Instant periodStart, Instant periodEnd) {
        List<String> ids = session.getMapper(RelationalEngineQueryMapper.class).selectSucceededPaymentIdsInWindow(
                merchantId, toUtcDateTime(periodStart), toUtcDateTime(periodEnd));
        return Optional.of(List.copyOf(ids));
    }

    @Override
    public Optional<List<String>> findSucceededRefundIdsForReconciliation(
            String merchantId, Instant periodStart, Instant periodEnd, Set<String> exceptionOrderIds) {
        RelationalEngineQueryMapper mapper = session.getMapper(RelationalEngineQueryMapper.class);
        LocalDateTime startUtc = toUtcDateTime(periodStart);
        LocalDateTime endUtc = toUtcDateTime(periodEnd);
        var refundIds = new TreeSet<String>();
        refundIds.addAll(mapper.selectSucceededRefundIdsInWindow(merchantId, startUtc, endUtc));
        if (exceptionOrderIds != null && !exceptionOrderIds.isEmpty()) {
            List<String> orderList = List.copyOf(exceptionOrderIds);
            for (int start = 0; start < orderList.size(); start += BATCH_CHUNK_SIZE) {
                List<String> chunk = orderList.subList(start, Math.min(start + BATCH_CHUNK_SIZE, orderList.size()));
                refundIds.addAll(mapper.selectSucceededRefundIdsByOrders(merchantId, endUtc, chunk));
            }
        }
        return Optional.of(List.copyOf(refundIds));
    }

    @Override
    public Optional<AccessContext> findAccessContext(String userId) {
        RelationalAccessContext context = router.loadAccessContext(userId)
                .orElseThrow(() -> new BusinessException(CommonErrorCode.NOT_FOUND));
        return Optional.of(context.toAccessContext());
    }

    @Override
    public Optional<Set<String>> findActiveSupplierIdsByUser(String userId) {
        List<ActiveSupplierAccessRow> rows = session.getMapper(RbacMapper.class)
                .selectActiveSuppliersByUser(userId);
        if (rows.isEmpty()) {
            return Optional.of(Set.of());
        }
        var ids = new LinkedHashSet<String>(rows.size());
        for (ActiveSupplierAccessRow row : rows) {
            ids.add(row.supplierId());
        }
        return Optional.of(Collections.unmodifiableSet(ids));
    }

    @Override
    public <T extends Aggregate> Optional<NewestPage<T>> queryNewestPageByOrderId(
            Class<T> type, String orderId, Query query) {
        Objects.requireNonNull(query, "query");
        if (orderId == null || orderId.isBlank()) {
            return Optional.empty();
        }
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (!table.supportsOrderIdPushdown()) {
            return Optional.empty();
        }
        if (table.isStaticallyEmptyFilter(query.ownerId(), query.merchantId(), query.state())) {
            return Optional.of(new NewestPage<>(List.of(), null));
        }
        CompositeCursor cursor = null;
        if (query.afterId() != null) {
            cursor = resolveOrderIdNewestCursor(table, orderId, query).orElse(null);
            if (cursor == null) {
                return Optional.of(new NewestPage<>(List.of(), null));
            }
        }
        LocalDateTime cursorTime = cursor == null ? null : fromEpochMillis(cursor.updatedAtMs());
        String cursorId = cursor == null ? null : cursor.aggregateId();
        List<KeyTimestampRow> keyRows = session.getMapper(RelationalEngineQueryMapper.class)
                .selectAggregateNewestKeysByOrderId(
                        table, orderId, query.ownerId(), query.merchantId(), query.state(),
                        cursor != null, cursorTime, cursorId, query.limit());
        return Optional.of(hydrateNewestPage(type, keyRows, query.limit()));
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<NewestPage<T>> queryNewestPageBySuppliers(
            Class<T> type, Set<String> supplierIds, String orderId, String state, String afterId, int limit) {
        if (type == Shipment.class) {
            return Optional.of((NewestPage<T>) querySupplierShipmentsPage(supplierIds, orderId, state, afterId, limit));
        }
        if (type == FulfillmentDispatch.class) {
            return Optional.of(
                    (NewestPage<T>) querySupplierDispatchesPage(supplierIds, orderId, state, afterId, limit));
        }
        return Optional.empty();
    }

    @Override
    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<List<T>> findDropshipByOrderIds(
            Class<T> type, String merchantId, Collection<String> orderIds) {
        if (type != Shipment.class) {
            return Optional.empty();
        }
        return Optional.of((List<T>) router.findDropshipShipmentsByOrderIds(session, merchantId, orderIds));
    }

    private NewestPage<Shipment> querySupplierShipmentsPage(
            Set<String> supplierIds, String orderId, String state, String afterId, int limit) {
        List<String> normalizedSuppliers = normalizeSortedIds(supplierIds);
        if (normalizedSuppliers.isEmpty()) {
            return new NewestPage<>(List.of(), null);
        }
        RelationalEngineQueryMapper mapper = session.getMapper(RelationalEngineQueryMapper.class);
        CompositeCursor cursor = null;
        if (afterId != null) {
            cursor = resolveSupplierCursor(afterId,
                    () -> mapper.selectSupplierShipmentSortTimeById(afterId, normalizedSuppliers, orderId, state))
                    .orElse(null);
            if (cursor == null) {
                return new NewestPage<>(List.of(), null);
            }
        }
        LocalDateTime cursorTime = cursor == null ? null : fromEpochMillis(cursor.updatedAtMs());
        String cursorId = cursor == null ? null : cursor.aggregateId();
        List<KeyTimestampRow> keyRows = mapper.selectSupplierShipmentNewestKeys(
                normalizedSuppliers, orderId, state, cursor != null, cursorTime, cursorId, limit);
        return hydrateNewestPage(Shipment.class, keyRows, limit);
    }

    private NewestPage<FulfillmentDispatch> querySupplierDispatchesPage(
            Set<String> supplierIds, String orderId, String state, String afterId, int limit) {
        List<String> normalizedSuppliers = normalizeSortedIds(supplierIds);
        if (normalizedSuppliers.isEmpty()) {
            return new NewestPage<>(List.of(), null);
        }
        RelationalEngineQueryMapper mapper = session.getMapper(RelationalEngineQueryMapper.class);
        CompositeCursor cursor = null;
        if (afterId != null) {
            cursor = resolveSupplierCursor(afterId,
                    () -> mapper.selectSupplierDispatchSortTimeById(afterId, normalizedSuppliers, orderId, state))
                    .orElse(null);
            if (cursor == null) {
                return new NewestPage<>(List.of(), null);
            }
        }
        LocalDateTime cursorTime = cursor == null ? null : fromEpochMillis(cursor.updatedAtMs());
        String cursorId = cursor == null ? null : cursor.aggregateId();
        List<KeyTimestampRow> keyRows = mapper.selectSupplierDispatchNewestKeys(
                normalizedSuppliers, orderId, state, cursor != null, cursorTime, cursorId, limit);
        return hydrateNewestPage(FulfillmentDispatch.class, keyRows, limit);
    }

    @Override
    public Optional<Long> countActionablePendingQuotes(String merchantId, Instant activeAt) {
        if (merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        long count = session.getMapper(RelationalEngineQueryMapper.class)
                .countActionablePendingQuotes(merchantId, toUtcDateTime(activeAt));
        return Optional.of(count);
    }

    private TradeDashboardSummary buildTradeDashboardSummary(
            RelationalEngineQueryMapper mapper,
            String merchantId,
            LocalDateTime startUtc,
            LocalDateTime endUtc,
            long ordersCreated,
            Map<String, Long> ordersByState,
            long pendingShipments,
            boolean includeFinance) {
        long paidOrders = 0L;
        long paidGmvCents = 0L;
        long confirmedPaymentCents = 0L;
        var paidByDay = new TreeMap<String, DailyPaidTotal>();
        long refundedCents = 0L;
        long netPaidCents = 0L;
        if (includeFinance) {
            confirmedPaymentCents = merchantId == null
                    ? mapper.sumConfirmedPaymentsPlatform(startUtc, endUtc)
                    : mapper.sumConfirmedPaymentsByMerchant(merchantId, startUtc, endUtc);
            List<DailyPaidTotalRow> dayRows = merchantId == null
                    ? mapper.selectAcceptedPaymentsByDayPlatform(startUtc, endUtc)
                    : mapper.selectAcceptedPaymentsByDayByMerchant(merchantId, startUtc, endUtc);
            for (DailyPaidTotalRow row : dayRows) {
                paidByDay.put(row.paidDay(), new DailyPaidTotal(row.paidOrders(), row.paidGmvCents()));
                paidOrders = Math.addExact(paidOrders, row.paidOrders());
                paidGmvCents = Math.addExact(paidGmvCents, row.paidGmvCents());
            }
            RefundSummaryRow refundSummary = merchantId == null
                    ? mapper.sumSucceededRefundsPlatform(startUtc, endUtc)
                    : mapper.sumSucceededRefundsByMerchant(merchantId, startUtc, endUtc);
            long acceptedRefunded = refundSummary == null ? 0L : refundSummary.acceptedRefundedCents();
            refundedCents = refundSummary == null ? 0L : refundSummary.totalRefundedCents();
            netPaidCents = Math.subtractExact(paidGmvCents, acceptedRefunded);
        }
        return new TradeDashboardSummary(
                ordersCreated,
                Map.copyOf(ordersByState),
                pendingShipments,
                paidOrders,
                paidGmvCents,
                confirmedPaymentCents,
                Map.copyOf(paidByDay),
                refundedCents,
                netPaidCents);
    }

    private Optional<CompositeCursor> resolveNewestCursor(RelationalAggregateTable table, Query query) {
        Optional<CompositeCursor> parsed = CompositeCursor.tryParse(query.afterId());
        if (parsed.isPresent()) {
            return parsed;
        }
        LocalDateTime sortTime = session.getMapper(RelationalEngineQueryMapper.class).selectAggregateSortTimeById(
                table, query.afterId(), query.ownerId(), query.merchantId(), query.state());
        if (sortTime == null) {
            return Optional.empty();
        }
        return Optional.of(new CompositeCursor(toEpochMillis(sortTime), query.afterId()));
    }

    private Optional<CompositeCursor> resolveOrderIdNewestCursor(
            RelationalAggregateTable table, String orderId, Query query) {
        Optional<CompositeCursor> parsed = CompositeCursor.tryParse(query.afterId());
        if (parsed.isPresent()) {
            return parsed;
        }
        LocalDateTime sortTime = session.getMapper(RelationalEngineQueryMapper.class)
                .selectAggregateSortTimeByIdAndOrderId(
                        table, query.afterId(), orderId, query.ownerId(), query.merchantId(), query.state());
        return sortTime == null
                ? Optional.empty()
                : Optional.of(new CompositeCursor(toEpochMillis(sortTime), query.afterId()));
    }

    private Optional<CompositeCursor> resolveSupplierCursor(
            String afterId, java.util.function.Supplier<LocalDateTime> sortTimeLookup) {
        Optional<CompositeCursor> parsed = CompositeCursor.tryParse(afterId);
        if (parsed.isPresent()) {
            return parsed;
        }
        LocalDateTime sortTime = sortTimeLookup.get();
        return sortTime == null
                ? Optional.empty()
                : Optional.of(new CompositeCursor(toEpochMillis(sortTime), afterId));
    }

    private <T extends Aggregate> NewestPage<T> hydrateNewestPage(
            Class<T> type, List<KeyTimestampRow> keyRows, int limit) {
        if (keyRows.isEmpty()) {
            return new NewestPage<>(List.of(), null);
        }
        List<String> ids = keyRows.stream().map(KeyTimestampRow::id).toList();
        Map<String, T> loadedById = router.findAllByIds(session, type, ids);
        var entries = new ArrayList<NewestEntry<T>>(keyRows.size());
        for (KeyTimestampRow keyRow : keyRows) {
            T loaded = loadedById.get(keyRow.id());
            if (loaded != null) {
                entries.add(new NewestEntry<>(loaded, toEpochMillis(keyRow.sortTime())));
            }
        }
        String nextCursor = entries.size() < limit || entries.isEmpty()
                ? null
                : entries.get(entries.size() - 1).cursor();
        return new NewestPage<>(List.copyOf(entries), nextCursor);
    }

    private <T extends Aggregate> List<T> hydrateOrderedList(Class<T> type, List<String> ids) {
        Map<String, T> loadedById = router.findAllByIds(session, type, ids);
        var items = new ArrayList<T>(loadedById.size());
        for (String id : ids) {
            T item = loadedById.get(id);
            if (item != null) {
                items.add(item);
            }
        }
        return List.copyOf(items);
    }

    private static List<String> normalizeSortedIds(Set<String> rawIds) {
        if (rawIds == null || rawIds.isEmpty()) {
            return List.of();
        }
        var sorted = new TreeSet<String>();
        for (String id : rawIds) {
            if (id != null && !id.isBlank()) {
                sorted.add(id.strip());
            }
        }
        return sorted.isEmpty() ? List.of() : List.copyOf(sorted);
    }

    private static String escapeLikeKeyword(String keyword) {
        return "%" + keyword.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }

    private static long addIfState(long current, String actualState, ListingState expected, long delta) {
        return expected.name().equals(actualState) ? Math.addExact(current, delta) : current;
    }

    private static LocalDateTime toUtcDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    private static long toEpochMillis(LocalDateTime dateTime) {
        return dateTime == null ? 0L : dateTime.toInstant(ZoneOffset.UTC).toEpochMilli();
    }

    private static LocalDateTime fromEpochMillis(long epochMillis) {
        return LocalDateTime.ofInstant(Instant.ofEpochMilli(epochMillis), ZoneOffset.UTC);
    }
}
