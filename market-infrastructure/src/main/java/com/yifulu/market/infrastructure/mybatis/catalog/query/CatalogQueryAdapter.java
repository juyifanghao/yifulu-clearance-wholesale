package com.yifulu.market.infrastructure.mybatis.catalog.query;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository.CatalogCandidate;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository.CatalogQuery;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository.PriceCursor;
import com.yifulu.market.domain.catalog.model.valobj.CatalogSort;
import com.yifulu.market.domain.catalog.service.CatalogKeywordSearch;
import com.yifulu.market.domain.merchant.model.aggregate.PickupPoint;
import com.yifulu.market.domain.shared.Aggregate;
import com.yifulu.market.domain.shared.ReadRepository.CompositeCursor;
import com.yifulu.market.domain.shared.ReadRepository.NewestEntry;
import com.yifulu.market.domain.shared.ReadRepository.NewestPage;
import com.yifulu.market.domain.shared.Repository.Query;
import com.yifulu.market.domain.shared.model.valobj.MarketScene;
import com.yifulu.market.infrastructure.mybatis.operations.query.KeyTimestampRow;
import com.yifulu.market.infrastructure.mybatis.tx.AggregateAdapterRegistry;
import com.yifulu.market.infrastructure.mybatis.tx.AggregateCursorQueryMapper;
import com.yifulu.market.infrastructure.mybatis.tx.IdentityMerchantAggregateAdapter;
import com.yifulu.market.infrastructure.mybatis.tx.RelationalAggregateTable;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型目录检索与聚合游标分页水合读模型适配器。
 *
 * <p>负责直查 {@code clearance_lot}/{@code wholesale_offer} 公开商品目录检索、店铺目录及通用游标分页、
 * 按订单下推分页与有序批量水合，完整保持原有索引下推与 UTC 毫秒游标语义。
 */
public final class CatalogQueryAdapter {
    private final AggregateAdapterRegistry registry;
    private final IdentityMerchantAggregateAdapter identityMerchant;

    public CatalogQueryAdapter(
            AggregateAdapterRegistry registry,
            IdentityMerchantAggregateAdapter identityMerchant) {
        this.registry = Objects.requireNonNull(registry, "registry");
        this.identityMerchant = Objects.requireNonNull(identityMerchant, "identityMerchant");
    }

    public List<String> searchCatalogIds(SqlSession session, CatalogQuery catalogQuery) {
        Objects.requireNonNull(catalogQuery, "catalogQuery");
        if (catalogQuery.sortBy().isPriceSorted()) {
            return searchCatalogCandidates(session, catalogQuery).stream()
                    .map(CatalogCandidate::id)
                    .toList();
        }
        String scene = catalogQuery.scene();
        boolean wantClearance = (scene == null || MarketScene.CLEARANCE.name().equals(scene))
                && catalogQuery.spuId() == null
                && !catalogQuery.sampleOnly()
                && !catalogQuery.mixedBatchOnly();
        boolean wantWholesale = (scene == null || MarketScene.WHOLESALE.name().equals(scene))
                && catalogQuery.saleMode() == null
                && !catalogQuery.inspectionOnly();
        if (!wantClearance && !wantWholesale) {
            return List.of();
        }
        CatalogQueryMapper mapper = session.getMapper(CatalogQueryMapper.class);
        CatalogKeywordSearch.SearchPlan plan = CatalogKeywordSearch.parse(catalogQuery.keyword());
        List<List<CatalogKeywordSearch.SubGroupClause>> keywordTerms = resolveKeywordTerms(mapper, plan);
        List<String> strictResult = runCatalogIdSearch(
                mapper, catalogQuery, wantClearance, wantWholesale, keywordTerms, false);
        if (!strictResult.isEmpty() || !plan.supportsFallbackOr()) {
            return strictResult;
        }
        return runCatalogIdSearch(
                mapper, catalogQuery, wantClearance, wantWholesale, keywordTerms, true);
    }

    private List<String> runCatalogIdSearch(
            CatalogQueryMapper mapper,
            CatalogQuery catalogQuery,
            boolean wantClearance,
            boolean wantWholesale,
            List<List<CatalogKeywordSearch.SubGroupClause>> keywordTerms,
            boolean matchAnyTerm) {
        String afterId = catalogQuery.afterId() == null ? "" : catalogQuery.afterId();
        boolean inStockOnly = catalogQuery.inStockOnly();
        boolean singleUnitOnly = catalogQuery.singleUnitOnly();
        boolean sampleOnly = catalogQuery.sampleOnly();
        boolean mixedBatchOnly = catalogQuery.mixedBatchOnly();
        int limit = catalogQuery.limit();
        List<String> clearanceIds = wantClearance
                ? mapper.searchClearanceCatalogIds(
                        toUtcDateTime(catalogQuery.activeAt()),
                        catalogQuery.category(),
                        catalogQuery.merchantId(),
                        catalogQuery.saleMode(),
                        keywordTerms,
                        matchAnyTerm,
                        inStockOnly,
                        singleUnitOnly,
                        afterId,
                        limit)
                : List.of();
        List<String> wholesaleIds = wantWholesale
                ? mapper.searchWholesaleCatalogIds(
                        catalogQuery.category(),
                        catalogQuery.merchantId(),
                        catalogQuery.spuId(),
                        keywordTerms,
                        matchAnyTerm,
                        inStockOnly,
                        singleUnitOnly,
                        sampleOnly,
                        mixedBatchOnly,
                        afterId,
                        limit)
                : List.of();
        if (clearanceIds.isEmpty()) {
            return wholesaleIds;
        }
        if (wholesaleIds.isEmpty()) {
            return clearanceIds;
        }
        var merged = new TreeSet<String>();
        merged.addAll(clearanceIds);
        merged.addAll(wholesaleIds);
        return merged.stream().limit(limit).toList();
    }

    public List<CatalogCandidate> searchCatalogCandidates(SqlSession session, CatalogQuery catalogQuery) {
        Objects.requireNonNull(catalogQuery, "catalogQuery");
        CatalogSort sortBy = catalogQuery.sortBy();
        if (!sortBy.isPriceSorted()) {
            return searchCatalogIds(session, catalogQuery).stream()
                    .map(id -> new CatalogCandidate(id, 0L))
                    .toList();
        }
        String scene = catalogQuery.scene();
        boolean wantClearance = (scene == null || MarketScene.CLEARANCE.name().equals(scene))
                && catalogQuery.spuId() == null
                && !catalogQuery.sampleOnly()
                && !catalogQuery.mixedBatchOnly();
        boolean wantWholesale = (scene == null || MarketScene.WHOLESALE.name().equals(scene))
                && catalogQuery.saleMode() == null
                && !catalogQuery.inspectionOnly();
        if (!wantClearance && !wantWholesale) {
            return List.of();
        }
        CatalogQueryMapper mapper = session.getMapper(CatalogQueryMapper.class);
        CatalogKeywordSearch.SearchPlan plan = CatalogKeywordSearch.parse(catalogQuery.keyword());
        List<List<CatalogKeywordSearch.SubGroupClause>> keywordTerms = resolveKeywordTerms(mapper, plan);
        List<CatalogCandidate> strictResult = runCatalogPriceSearch(
                mapper, catalogQuery, wantClearance, wantWholesale, keywordTerms, false);
        if (!strictResult.isEmpty() || !plan.supportsFallbackOr()) {
            return strictResult;
        }
        return runCatalogPriceSearch(
                mapper, catalogQuery, wantClearance, wantWholesale, keywordTerms, true);
    }

    private List<CatalogCandidate> runCatalogPriceSearch(
            CatalogQueryMapper mapper,
            CatalogQuery catalogQuery,
            boolean wantClearance,
            boolean wantWholesale,
            List<List<CatalogKeywordSearch.SubGroupClause>> keywordTerms,
            boolean matchAnyTerm) {
        CatalogSort sortBy = catalogQuery.sortBy();
        boolean inStockOnly = catalogQuery.inStockOnly();
        boolean singleUnitOnly = catalogQuery.singleUnitOnly();
        boolean sampleOnly = catalogQuery.sampleOnly();
        boolean mixedBatchOnly = catalogQuery.mixedBatchOnly();
        boolean ascending = sortBy.isAscendingPrice();
        PriceCursor priceCursor = catalogQuery.afterPriceCursor();
        boolean hasCursor = priceCursor != null;
        long cursorPrice = hasCursor ? priceCursor.priceCents() : 0L;
        String cursorId = hasCursor ? priceCursor.id() : "";
        int limit = catalogQuery.limit();
        List<CatalogPriceIdRow> clearanceRows = wantClearance
                ? mapper.searchClearanceCatalogByPrice(
                        toUtcDateTime(catalogQuery.activeAt()),
                        catalogQuery.category(),
                        catalogQuery.merchantId(),
                        catalogQuery.saleMode(),
                        keywordTerms,
                        matchAnyTerm,
                        inStockOnly,
                        singleUnitOnly,
                        ascending,
                        hasCursor,
                        cursorPrice,
                        cursorId,
                        limit)
                : List.of();
        List<CatalogPriceIdRow> wholesaleRows = wantWholesale
                ? mapper.searchWholesaleCatalogByPrice(
                        catalogQuery.category(),
                        catalogQuery.merchantId(),
                        catalogQuery.spuId(),
                        keywordTerms,
                        matchAnyTerm,
                        inStockOnly,
                        singleUnitOnly,
                        sampleOnly,
                        mixedBatchOnly,
                        ascending,
                        hasCursor,
                        cursorPrice,
                        cursorId,
                        limit)
                : List.of();
        if (clearanceRows.isEmpty()) {
            return wholesaleRows.stream()
                    .map(row -> new CatalogCandidate(row.id(), row.sortPriceCents()))
                    .toList();
        }
        if (wholesaleRows.isEmpty()) {
            return clearanceRows.stream()
                    .map(row -> new CatalogCandidate(row.id(), row.sortPriceCents()))
                    .toList();
        }
        Comparator<CatalogCandidate> order = ascending
                ? Comparator.comparingLong(CatalogCandidate::sortPriceCents)
                        .thenComparing(CatalogCandidate::id)
                : Comparator.comparingLong(CatalogCandidate::sortPriceCents)
                        .reversed()
                        .thenComparing(CatalogCandidate::id, Comparator.reverseOrder());
        var merged = new ArrayList<CatalogCandidate>(clearanceRows.size() + wholesaleRows.size());
        for (CatalogPriceIdRow row : clearanceRows) {
            merged.add(new CatalogCandidate(row.id(), row.sortPriceCents()));
        }
        for (CatalogPriceIdRow row : wholesaleRows) {
            merged.add(new CatalogCandidate(row.id(), row.sortPriceCents()));
        }
        merged.sort(order);
        return merged.size() <= limit ? List.copyOf(merged) : List.copyOf(merged.subList(0, limit));
    }

    private static List<List<CatalogKeywordSearch.SubGroupClause>> resolveKeywordTerms(
            CatalogQueryMapper mapper, CatalogKeywordSearch.SearchPlan plan) {
        if (plan.isEmpty()) {
            return null;
        }
        List<List<CatalogKeywordSearch.SubGroupClause>> rawTerms = plan.toSubGroupClauses();
        var resolvedTerms = new ArrayList<List<CatalogKeywordSearch.SubGroupClause>>(rawTerms.size());
        for (List<CatalogKeywordSearch.SubGroupClause> subGroups : rawTerms) {
            var resolvedGroups = new ArrayList<CatalogKeywordSearch.SubGroupClause>(subGroups.size());
            for (CatalogKeywordSearch.SubGroupClause sg : subGroups) {
                resolvedGroups.add(sg.withMatchedMerchantIds(resolveMatchedMerchantIds(mapper, sg)));
            }
            resolvedTerms.add(List.copyOf(resolvedGroups));
        }
        return List.copyOf(resolvedTerms);
    }

    private static List<String> resolveMatchedMerchantIds(
            CatalogQueryMapper mapper, CatalogKeywordSearch.SubGroupClause sg) {
        var matched = new LinkedHashSet<String>();
        if (sg.mergedFulltextQuery() != null) {
            matched.addAll(mapper.findActiveMerchantIdsByShopNameFulltext(sg.mergedFulltextQuery(), null));
            matched.addAll(mapper.findActiveMerchantIdsByLegalNameFulltext(sg.mergedFulltextQuery(), null));
        }
        for (CatalogKeywordSearch.VariantPattern gv : sg.guardedVariants()) {
            matched.addAll(mapper.findActiveMerchantIdsByShopNameFulltext(gv.fulltextExpr(), gv.likePattern()));
            matched.addAll(mapper.findActiveMerchantIdsByLegalNameFulltext(gv.fulltextExpr(), gv.likePattern()));
        }
        for (String pat : sg.fallbackLikePatterns()) {
            matched.addAll(mapper.findActiveMerchantIdsByNameLikeFallback(pat));
        }
        return matched.isEmpty() ? List.of() : List.copyOf(matched);
    }

    @SuppressWarnings("unchecked")
    public <T extends Aggregate> List<T> query(SqlSession session, Class<T> type, Query query) {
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
            return (List<T>) identityMerchant.listEnabledPickupPointsPage(
                    session, query.merchantId(), afterId, query.limit());
        }
        List<String> ids = session.getMapper(AggregateCursorQueryMapper.class).selectAggregateIdsByFilter(
                table, query.ownerId(), query.merchantId(), query.state(), afterId, query.limit());
        if (ids.isEmpty()) {
            return List.of();
        }
        return hydrateOrderedList(session, type, ids);
    }

    public <T extends Aggregate> NewestPage<T> queryNewestPage(SqlSession session, Class<T> type, Query query) {
        Objects.requireNonNull(query, "query");
        RelationalAggregateTable table = RelationalAggregateTable.of(type);
        if (table.isStaticallyEmptyFilter(query.ownerId(), query.merchantId(), query.state())) {
            return new NewestPage<>(List.of(), null);
        }
        CompositeCursor cursor = null;
        if (query.afterId() != null) {
            cursor = resolveNewestCursor(session, table, query).orElse(null);
            if (cursor == null) {
                return new NewestPage<>(List.of(), null);
            }
        }
        LocalDateTime cursorTime = cursor == null ? null : fromEpochMillis(cursor.updatedAtMs());
        String cursorId = cursor == null ? null : cursor.aggregateId();
        List<KeyTimestampRow> keyRows = session.getMapper(AggregateCursorQueryMapper.class)
                .selectAggregateNewestKeysByFilter(
                        table,
                        query.ownerId(),
                        query.merchantId(),
                        query.state(),
                        cursor != null,
                        cursorTime,
                        cursorId,
                        query.limit());
        return hydrateNewestPage(session, type, keyRows, query.limit());
    }

    public <T extends Aggregate> Optional<NewestPage<T>> queryNewestPageByOrderId(
            SqlSession session, Class<T> type, String orderId, Query query) {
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
            cursor = resolveOrderIdNewestCursor(session, table, orderId, query).orElse(null);
            if (cursor == null) {
                return Optional.of(new NewestPage<>(List.of(), null));
            }
        }
        LocalDateTime cursorTime = cursor == null ? null : fromEpochMillis(cursor.updatedAtMs());
        String cursorId = cursor == null ? null : cursor.aggregateId();
        List<KeyTimestampRow> keyRows = session.getMapper(AggregateCursorQueryMapper.class)
                .selectAggregateNewestKeysByOrderId(
                        table, orderId, query.ownerId(), query.merchantId(), query.state(),
                        cursor != null, cursorTime, cursorId, query.limit());
        return Optional.of(hydrateNewestPage(session, type, keyRows, query.limit()));
    }

    public <T extends Aggregate> NewestPage<T> hydrateNewestPage(
            SqlSession session, Class<T> type, List<KeyTimestampRow> keyRows, int limit) {
        if (keyRows.isEmpty()) {
            return new NewestPage<>(List.of(), null);
        }
        List<String> ids = keyRows.stream().map(KeyTimestampRow::id).toList();
        Map<String, T> loadedById = registry.findAllByIds(session, type, ids);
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

    private <T extends Aggregate> List<T> hydrateOrderedList(SqlSession session, Class<T> type, List<String> ids) {
        Map<String, T> loadedById = registry.findAllByIds(session, type, ids);
        var items = new ArrayList<T>(loadedById.size());
        for (String id : ids) {
            T item = loadedById.get(id);
            if (item != null) {
                items.add(item);
            }
        }
        return List.copyOf(items);
    }

    private Optional<CompositeCursor> resolveNewestCursor(
            SqlSession session, RelationalAggregateTable table, Query query) {
        Optional<CompositeCursor> parsed = CompositeCursor.tryParse(query.afterId());
        if (parsed.isPresent()) {
            return parsed;
        }
        LocalDateTime sortTime = session.getMapper(AggregateCursorQueryMapper.class).selectAggregateSortTimeById(
                table, query.afterId(), query.ownerId(), query.merchantId(), query.state());
        if (sortTime == null) {
            return Optional.empty();
        }
        return Optional.of(new CompositeCursor(toEpochMillis(sortTime), query.afterId()));
    }

    private Optional<CompositeCursor> resolveOrderIdNewestCursor(
            SqlSession session, RelationalAggregateTable table, String orderId, Query query) {
        Optional<CompositeCursor> parsed = CompositeCursor.tryParse(query.afterId());
        if (parsed.isPresent()) {
            return parsed;
        }
        LocalDateTime sortTime = session.getMapper(AggregateCursorQueryMapper.class)
                .selectAggregateSortTimeByIdAndOrderId(
                        table, query.afterId(), orderId, query.ownerId(), query.merchantId(), query.state());
        return sortTime == null
                ? Optional.empty()
                : Optional.of(new CompositeCursor(toEpochMillis(sortTime), query.afterId()));
    }

    public static LocalDateTime toUtcDateTime(Instant instant) {
        return LocalDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    public static long toEpochMillis(LocalDateTime dateTime) {
        return dateTime == null ? 0L : dateTime.toInstant(ZoneOffset.UTC).toEpochMilli();
    }

    public static LocalDateTime fromEpochMillis(long epochMillis) {
        return LocalDateTime.ofInstant(Instant.ofEpochMilli(epochMillis), ZoneOffset.UTC);
    }
}
