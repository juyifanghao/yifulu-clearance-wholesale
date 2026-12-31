package com.yifulu.market.infrastructure.mybatis.operations.query;

import com.yifulu.market.domain.catalog.model.valobj.ListingState;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository.BuyerDashboardSummary;
import com.yifulu.market.domain.shared.ReadRepository.CatalogDashboardSummary;
import com.yifulu.market.domain.shared.ReadRepository.DailyPaidTotal;
import com.yifulu.market.domain.shared.ReadRepository.PlatformInvoiceQueueSummary;
import com.yifulu.market.domain.shared.ReadRepository.TradeDashboardSummary;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.infrastructure.mybatis.catalog.query.CatalogQueryAdapter;
import com.yifulu.market.infrastructure.mybatis.tx.RelationalAggregateTable;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型经营看板与聚合状态统计读模型适配器。
 *
 * <p>集中承载交易看板、商品目录看板、按日实付汇总、待处理清仓议价计数及按商家/状态分组统计 SQL 下推。
 */
public final class DashboardQueryAdapter {
    private static final int BATCH_CHUNK_SIZE = 200;

    public <T extends Aggregate> Map<String, Long> countByMerchant(
            SqlSession session, Class<T> type, Set<String> merchantIds, String state) {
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
        DashboardQueryMapper mapper = session.getMapper(DashboardQueryMapper.class);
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

    public <T extends Aggregate> Map<String, Long> countByState(
            SqlSession session, Class<T> type, String merchantId) {
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (table.isStaticallyEmptyFilter(null, merchantId, null)) {
            return Map.of();
        }
        List<StateCountRow> rows = session.getMapper(DashboardQueryMapper.class)
                .countByStateFiltered(table, merchantId);
        var counts = new HashMap<String, Long>(rows.size());
        for (StateCountRow row : rows) {
            counts.put(row.stateKey() == null ? "" : row.stateKey(), row.rowCount());
        }
        return Map.copyOf(counts);
    }

    public <T extends Aggregate> Map<String, Long> countByStates(
            SqlSession session, Class<T> type, String merchantId, Set<String> states) {
        if (states == null || states.isEmpty()) {
            return Map.of();
        }
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (table.isStaticallyEmptyFilter(null, merchantId, null)) {
            return Map.of();
        }
        if (table.stateMode() != RelationalAggregateTable.StateMode.TEXT_COLUMN) {
            Map<String, Long> allStates = countByState(session, type, merchantId);
            var filtered = new HashMap<String, Long>();
            for (String state : states) {
                if (state != null) {
                    Long count = allStates.get(state);
                    if (count != null && count > 0L) {
                        filtered.put(state, count);
                    }
                }
            }
            return Map.copyOf(filtered);
        }
        List<String> sortedStates = List.copyOf(new TreeSet<>(states));
        List<StateCountRow> rows = session.getMapper(DashboardQueryMapper.class)
                .countByStatesFiltered(table, merchantId, sortedStates);
        var counts = new HashMap<String, Long>(rows.size());
        for (StateCountRow row : rows) {
            if (row.rowCount() > 0L) {
                counts.put(row.stateKey() == null ? "" : row.stateKey(), row.rowCount());
            }
        }
        return Map.copyOf(counts);
    }

    public Optional<PlatformInvoiceQueueSummary> summarizePlatformInvoiceQueues(SqlSession session) {
        PlatformInvoiceQueueRow row = session.getMapper(DashboardQueryMapper.class).summarizePlatformInvoiceQueues();
        if (row == null) {
            return Optional.of(new PlatformInvoiceQueueSummary(0L, 0L));
        }
        return Optional.of(new PlatformInvoiceQueueSummary(
                row.pendingInvoices(), row.pendingRedFlushVerifications()));
    }

    public Optional<Long> countUnresolvedReconciliationMismatches(SqlSession session) {
        List<Integer> scopes = session.getMapper(DashboardQueryMapper.class)
                .selectUnresolvedReconciliationMismatchScopes();
        return Optional.of((long) scopes.size());
    }

    public Optional<TradeDashboardSummary> summarizeTradeDashboard(
            SqlSession session,
            String merchantId,
            Instant windowStart,
            Instant windowEnd,
            boolean includeOrders,
            boolean includePendingShipments,
            boolean includeFinance) {
        DashboardQueryMapper mapper = session.getMapper(DashboardQueryMapper.class);
        LocalDateTime startUtc = CatalogQueryAdapter.toUtcDateTime(windowStart);
        LocalDateTime endUtc = CatalogQueryAdapter.toUtcDateTime(windowEnd);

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

    public Optional<CatalogDashboardSummary> summarizeCatalogDashboard(
            SqlSession session, String merchantId, Instant activeAt) {
        DashboardQueryMapper mapper = session.getMapper(DashboardQueryMapper.class);
        LocalDateTime activeAtUtc = CatalogQueryAdapter.toUtcDateTime(activeAt);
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
                        row.activeCount());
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
        Map<String, Long> publishedClearanceByCategory = new TreeMap<>();
        Map<String, Long> publishedWholesaleByCategory = new TreeMap<>();
        if (merchantId == null) {
            for (CatalogCategoryCountRow row : mapper.selectPublishedCategoryCountsPlatform(activeAtUtc)) {
                if (row.categoryCode() == null || row.categoryCode().isBlank() || row.publishedCount() <= 0L) {
                    continue;
                }
                if (MarketScene.CLEARANCE.name().equals(row.scene())) {
                    publishedClearanceByCategory.merge(row.categoryCode(), row.publishedCount(), Math::addExact);
                } else if (MarketScene.WHOLESALE.name().equals(row.scene())) {
                    publishedWholesaleByCategory.merge(row.categoryCode(), row.publishedCount(), Math::addExact);
                }
            }
        }
        MerchantLowStockRow lowStockRow = merchantId == null
                ? null
                : mapper.countMerchantLowStockItems(merchantId, activeAtUtc);
        Long lowStockWholesale = lowStockRow == null ? null : lowStockRow.wholesaleLowStock();
        Long lowStockClearance = lowStockRow == null ? null : lowStockRow.clearanceLowStock();
        return Optional.of(new CatalogDashboardSummary(
                pendingClearance,
                publishedClearance,
                suspendedClearance,
                pendingWholesale,
                publishedWholesale,
                suspendedWholesale,
                lowStockWholesale,
                lowStockClearance,
                publishedClearanceByCategory,
                publishedWholesaleByCategory));
    }

    public Optional<Long> countActionablePendingQuotes(SqlSession session, String merchantId, Instant activeAt) {
        if (merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        long count = session.getMapper(DashboardQueryMapper.class)
                .countActionablePendingQuotes(merchantId, CatalogQueryAdapter.toUtcDateTime(activeAt));
        return Optional.of(count);
    }

    public Optional<Long> countActionablePendingAppointments(
            SqlSession session, String merchantId, Instant activeAt) {
        if (merchantId == null || merchantId.isBlank()) {
            return Optional.empty();
        }
        long count = session.getMapper(DashboardQueryMapper.class)
                .countActionablePendingAppointments(merchantId, CatalogQueryAdapter.toUtcDateTime(activeAt));
        return Optional.of(count);
    }

    public Optional<BuyerDashboardSummary> summarizeBuyerDashboard(
            SqlSession session, String buyerId, Instant windowStart, Instant activeAt) {
        if (buyerId == null || buyerId.isBlank()) {
            return Optional.empty();
        }
        Objects.requireNonNull(windowStart, "windowStart");
        Objects.requireNonNull(activeAt, "activeAt");
        DashboardQueryMapper mapper = session.getMapper(DashboardQueryMapper.class);
        LocalDateTime startUtc = CatalogQueryAdapter.toUtcDateTime(windowStart);
        LocalDateTime activeAtUtc = CatalogQueryAdapter.toUtcDateTime(activeAt);

        long ordersCreated = 0L;
        var ordersByState = new TreeMap<String, Long>();
        for (StateCountRow row : mapper.countOrdersByStateByBuyer(buyerId, startUtc, activeAtUtc)) {
            if (row.rowCount() > 0L) {
                ordersByState.put(row.stateKey(), row.rowCount());
                ordersCreated = Math.addExact(ordersCreated, row.rowCount());
            }
        }
        long pendingQuotes = mapper.countBuyerPendingQuotes(buyerId, activeAtUtc);
        long pendingAppointments = mapper.countBuyerPendingAppointments(buyerId, activeAtUtc);
        long pendingAfterSales = mapper.countBuyerPendingAfterSales(buyerId);
        long pendingPay = Math.addExact(
                Math.addExact(
                        ordersByState.getOrDefault("PENDING_PAYMENT", 0L),
                        ordersByState.getOrDefault("AWAITING_FREIGHT_CONFIRM", 0L)),
                ordersByState.getOrDefault("AWAITING_FREIGHT_QUOTE", 0L));
        long pendingReceive = 0L;
        long pendingPickup = 0L;
        for (StateCountRow row : mapper.countBuyerActiveOrdersByDelivery(buyerId)) {
            if ("PICKUP".equals(row.stateKey())) {
                pendingPickup = Math.addExact(pendingPickup, row.rowCount());
            } else if ("SHIP".equals(row.stateKey())) {
                pendingReceive = Math.addExact(pendingReceive, row.rowCount());
            }
        }
        long invoiceCount = mapper.countBuyerValidInvoices(buyerId);
        return Optional.of(new BuyerDashboardSummary(
                ordersCreated,
                Map.copyOf(ordersByState),
                pendingQuotes,
                pendingAppointments,
                pendingAfterSales,
                pendingPay,
                pendingReceive,
                pendingPickup,
                invoiceCount));
    }

    private TradeDashboardSummary buildTradeDashboardSummary(
            DashboardQueryMapper mapper,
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

    private static long addIfState(long current, String actualState, ListingState expected, long delta) {
        return expected.name().equals(actualState) ? Math.addExact(current, delta) : current;
    }
}
