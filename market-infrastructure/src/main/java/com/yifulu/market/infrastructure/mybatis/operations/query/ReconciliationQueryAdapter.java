package com.yifulu.market.infrastructure.mybatis.operations.query;

import com.yifulu.market.domain.fulfillment.model.aggregate.FulfillmentDispatch;
import com.yifulu.market.domain.fulfillment.model.aggregate.Shipment;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository.CompositeCursor;
import com.yifulu.market.domain.shared.ReadRepository.NewestPage;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryAdapter;
import com.yifulu.market.infrastructure.mybatis.tx.AggregateCursorQueryMapper;
import com.yifulu.market.infrastructure.mybatis.tx.FulfillmentInvoiceAggregateAdapter;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Supplier;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型财务窗口对账与供应商代发对账读模型适配器。
 *
 * <p>集中承载收款/退款窗口对账预筛 SQL 以及供应商代发包裹、代发派单分页与按订单批量代发查询。
 */
public final class ReconciliationQueryAdapter {
    private static final int BATCH_CHUNK_SIZE = 200;

    private final CatalogQueryAdapter catalogQueries;
    private final FulfillmentInvoiceAggregateAdapter fulfillmentInvoice;

    public ReconciliationQueryAdapter(
            CatalogQueryAdapter catalogQueries,
            FulfillmentInvoiceAggregateAdapter fulfillmentInvoice) {
        this.catalogQueries = Objects.requireNonNull(catalogQueries, "catalogQueries");
        this.fulfillmentInvoice = Objects.requireNonNull(fulfillmentInvoice, "fulfillmentInvoice");
    }

    public Optional<List<String>> findSucceededPaymentIdsInWindow(
            SqlSession session, String merchantId, Instant periodStart, Instant periodEnd) {
        String scopedMerchant = normalizeNullableBlank(merchantId);
        List<String> ids = session.getMapper(ReconciliationQueryMapper.class).selectSucceededPaymentIdsInWindow(
                scopedMerchant,
                CatalogQueryAdapter.toUtcDateTime(periodStart),
                CatalogQueryAdapter.toUtcDateTime(periodEnd));
        return Optional.of(List.copyOf(ids));
    }

    public Optional<List<String>> findSucceededRefundIdsForReconciliation(
            SqlSession session,
            String merchantId,
            Instant periodStart,
            Instant periodEnd,
            Set<String> exceptionOrderIds) {
        ReconciliationQueryMapper mapper = session.getMapper(ReconciliationQueryMapper.class);
        String scopedMerchant = normalizeNullableBlank(merchantId);
        LocalDateTime startUtc = CatalogQueryAdapter.toUtcDateTime(periodStart);
        LocalDateTime endUtc = CatalogQueryAdapter.toUtcDateTime(periodEnd);
        var refundIds = new TreeSet<String>();
        refundIds.addAll(mapper.selectSucceededRefundIdsInWindow(scopedMerchant, startUtc, endUtc));
        if (exceptionOrderIds != null && !exceptionOrderIds.isEmpty()) {
            List<String> orderList = List.copyOf(exceptionOrderIds);
            for (int start = 0; start < orderList.size(); start += BATCH_CHUNK_SIZE) {
                List<String> chunk = orderList.subList(start, Math.min(start + BATCH_CHUNK_SIZE, orderList.size()));
                refundIds.addAll(mapper.selectSucceededRefundIdsByOrders(scopedMerchant, endUtc, chunk));
            }
        }
        return Optional.of(List.copyOf(refundIds));
    }

    public Optional<Set<String>> findExceptionalOrderIds(
            SqlSession session, Collection<String> orderIds, boolean historical) {
        if (orderIds == null || orderIds.isEmpty()) {
            return Optional.of(Set.of());
        }
        var uniqueIds = new LinkedHashSet<String>(orderIds.size());
        for (String orderId : orderIds) {
            if (orderId != null && !orderId.isBlank()) {
                uniqueIds.add(orderId.strip());
            }
        }
        if (uniqueIds.isEmpty()) {
            return Optional.of(Set.of());
        }
        ReconciliationQueryMapper mapper = session.getMapper(ReconciliationQueryMapper.class);
        List<String> idList = List.copyOf(uniqueIds);
        var exceptional = new LinkedHashSet<String>();
        for (int start = 0; start < idList.size(); start += BATCH_CHUNK_SIZE) {
            List<String> chunk = idList.subList(start, Math.min(start + BATCH_CHUNK_SIZE, idList.size()));
            exceptional.addAll(mapper.selectExceptionalOrderIds(chunk, historical));
        }
        return Optional.of(Set.copyOf(exceptional));
    }

    public List<String> findDispatchIdsInWindow(
            SqlSession session, String merchantId, String supplierId, Instant from, Instant to) {
        LocalDateTime fromUtc = from == null ? null : CatalogQueryAdapter.toUtcDateTime(from);
        LocalDateTime toUtc = to == null ? null : CatalogQueryAdapter.toUtcDateTime(to);
        List<String> ids = session.getMapper(ReconciliationQueryMapper.class).selectDispatchIdsInWindow(
                normalizeNullableBlank(merchantId),
                normalizeNullableBlank(supplierId),
                fromUtc,
                toUtc);
        return List.copyOf(ids);
    }

    private static String normalizeNullableBlank(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        return raw.strip();
    }

    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<NewestPage<T>> queryNewestPageBySuppliers(
            SqlSession session,
            Class<T> type,
            Set<String> supplierIds,
            String orderId,
            String state,
            String afterId,
            int limit) {
        if (type == Shipment.class) {
            return Optional.of((NewestPage<T>) querySupplierShipmentsPage(
                    session, supplierIds, orderId, state, afterId, limit));
        }
        if (type == FulfillmentDispatch.class) {
            return Optional.of((NewestPage<T>) querySupplierDispatchesPage(
                    session, supplierIds, orderId, state, afterId, limit));
        }
        return Optional.empty();
    }

    @SuppressWarnings("unchecked")
    public <T extends Aggregate> Optional<List<T>> findDropshipByOrderIds(
            SqlSession session, Class<T> type, String merchantId, Collection<String> orderIds) {
        if (type != Shipment.class) {
            return Optional.empty();
        }
        return Optional.of((List<T>) fulfillmentInvoice.findDropshipShipmentsByOrderIds(
                session, merchantId, orderIds));
    }

    private NewestPage<Shipment> querySupplierShipmentsPage(
            SqlSession session, Set<String> supplierIds, String orderId, String state, String afterId, int limit) {
        List<String> normalizedSuppliers = normalizeSortedIds(supplierIds);
        if (normalizedSuppliers.isEmpty()) {
            return new NewestPage<>(List.of(), null);
        }
        AggregateCursorQueryMapper mapper = session.getMapper(AggregateCursorQueryMapper.class);
        CompositeCursor cursor = null;
        if (afterId != null) {
            cursor = resolveSupplierCursor(afterId,
                    () -> mapper.selectSupplierShipmentSortTimeById(afterId, normalizedSuppliers, orderId, state))
                    .orElse(null);
            if (cursor == null) {
                return new NewestPage<>(List.of(), null);
            }
        }
        LocalDateTime cursorTime = cursor == null
                ? null
                : CatalogQueryAdapter.fromEpochMillis(cursor.updatedAtMs());
        String cursorId = cursor == null ? null : cursor.aggregateId();
        List<KeyTimestampRow> keyRows = mapper.selectSupplierShipmentNewestKeys(
                normalizedSuppliers, orderId, state, cursor != null, cursorTime, cursorId, limit);
        return catalogQueries.hydrateNewestPage(session, Shipment.class, keyRows, limit);
    }

    private NewestPage<FulfillmentDispatch> querySupplierDispatchesPage(
            SqlSession session, Set<String> supplierIds, String orderId, String state, String afterId, int limit) {
        List<String> normalizedSuppliers = normalizeSortedIds(supplierIds);
        if (normalizedSuppliers.isEmpty()) {
            return new NewestPage<>(List.of(), null);
        }
        AggregateCursorQueryMapper mapper = session.getMapper(AggregateCursorQueryMapper.class);
        CompositeCursor cursor = null;
        if (afterId != null) {
            cursor = resolveSupplierCursor(afterId,
                    () -> mapper.selectSupplierDispatchSortTimeById(afterId, normalizedSuppliers, orderId, state))
                    .orElse(null);
            if (cursor == null) {
                return new NewestPage<>(List.of(), null);
            }
        }
        LocalDateTime cursorTime = cursor == null
                ? null
                : CatalogQueryAdapter.fromEpochMillis(cursor.updatedAtMs());
        String cursorId = cursor == null ? null : cursor.aggregateId();
        List<KeyTimestampRow> keyRows = mapper.selectSupplierDispatchNewestKeys(
                normalizedSuppliers, orderId, state, cursor != null, cursorTime, cursorId, limit);
        return catalogQueries.hydrateNewestPage(session, FulfillmentDispatch.class, keyRows, limit);
    }

    private static Optional<CompositeCursor> resolveSupplierCursor(
            String afterId, Supplier<LocalDateTime> sortTimeLookup) {
        Optional<CompositeCursor> parsed = CompositeCursor.tryParse(afterId);
        if (parsed.isPresent()) {
            return parsed;
        }
        LocalDateTime sortTime = sortTimeLookup.get();
        return sortTime == null
                ? Optional.empty()
                : Optional.of(new CompositeCursor(CatalogQueryAdapter.toEpochMillis(sortTime), afterId));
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
}
