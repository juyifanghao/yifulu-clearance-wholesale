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
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import org.apache.ibatis.session.SqlSession;

/**
 * 关系型目录检索与聚合游标分页水合读模型适配器。
 *
 * <p>负责直查 {@code clearance_lot}/{@code wholesale_offer} 公开商品目录检索、店铺目录及通用游标分页、
 * 按订单下推分页与有序批量水合，完整保持原有索引下推与 UTC 毫秒游标语义。
 */
public final class CatalogQueryAdapter {
    private static final int MAX_MATCHED_MERCHANTS = 200;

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
        ResolvedKeywordPlan resolved = resolveKeywordPlan(mapper, plan, catalogQuery.merchantId());
        if (resolved.shortCircuitEmpty()) {
            return List.of();
        }
        List<String> strictResult = runCatalogIdSearch(
                mapper, catalogQuery, wantClearance, wantWholesale, resolved, false);
        if (!strictResult.isEmpty() || !plan.supportsFallbackOr()) {
            return strictResult;
        }
        return runCatalogIdSearch(
                mapper, catalogQuery, wantClearance, wantWholesale, resolved, true);
    }

    private List<String> runCatalogIdSearch(
            CatalogQueryMapper mapper,
            CatalogQuery catalogQuery,
            boolean wantClearance,
            boolean wantWholesale,
            ResolvedKeywordPlan resolved,
            boolean matchAnyTerm) {
        List<SearchBranch> branches = resolved.buildBranches(catalogQuery.merchantId(), matchAnyTerm);
        int limit = catalogQuery.limit();
        if (branches.size() == 1) {
            return executeIdBranch(mapper, catalogQuery, wantClearance, wantWholesale, branches.get(0), matchAnyTerm);
        }
        var merged = new TreeSet<String>();
        for (SearchBranch branch : branches) {
            merged.addAll(
                    executeIdBranch(mapper, catalogQuery, wantClearance, wantWholesale, branch, matchAnyTerm));
        }
        if (merged.isEmpty()) {
            return List.of();
        }
        return merged.stream().limit(limit).toList();
    }

    private List<String> executeIdBranch(
            CatalogQueryMapper mapper,
            CatalogQuery catalogQuery,
            boolean wantClearance,
            boolean wantWholesale,
            SearchBranch branch,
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
                        branch.merchantId(),
                        branch.merchantIds(),
                        catalogQuery.saleMode(),
                        branch.keywordTerms(),
                        matchAnyTerm,
                        inStockOnly,
                        singleUnitOnly,
                        afterId,
                        limit)
                : List.of();
        List<String> wholesaleIds = wantWholesale
                ? mapper.searchWholesaleCatalogIds(
                        catalogQuery.category(),
                        branch.merchantId(),
                        branch.merchantIds(),
                        catalogQuery.spuId(),
                        branch.keywordTerms(),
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
        ResolvedKeywordPlan resolved = resolveKeywordPlan(mapper, plan, catalogQuery.merchantId());
        if (resolved.shortCircuitEmpty()) {
            return List.of();
        }
        List<CatalogCandidate> strictResult = runCatalogPriceSearch(
                mapper, catalogQuery, wantClearance, wantWholesale, resolved, false);
        if (!strictResult.isEmpty() || !plan.supportsFallbackOr()) {
            return strictResult;
        }
        return runCatalogPriceSearch(
                mapper, catalogQuery, wantClearance, wantWholesale, resolved, true);
    }

    private List<CatalogCandidate> runCatalogPriceSearch(
            CatalogQueryMapper mapper,
            CatalogQuery catalogQuery,
            boolean wantClearance,
            boolean wantWholesale,
            ResolvedKeywordPlan resolved,
            boolean matchAnyTerm) {
        List<SearchBranch> branches = resolved.buildBranches(catalogQuery.merchantId(), matchAnyTerm);
        int limit = catalogQuery.limit();
        if (branches.size() == 1) {
            return executePriceBranch(
                    mapper, catalogQuery, wantClearance, wantWholesale, branches.get(0), matchAnyTerm);
        }
        boolean ascending = catalogQuery.sortBy().isAscendingPrice();
        Comparator<CatalogCandidate> order = ascending
                ? Comparator.comparingLong(CatalogCandidate::sortPriceCents)
                        .thenComparing(CatalogCandidate::id)
                : Comparator.comparingLong(CatalogCandidate::sortPriceCents)
                        .reversed()
                        .thenComparing(CatalogCandidate::id, Comparator.reverseOrder());
        var deduped = new LinkedHashMap<String, CatalogCandidate>();
        for (SearchBranch branch : branches) {
            List<CatalogCandidate> branchRows = executePriceBranch(
                    mapper, catalogQuery, wantClearance, wantWholesale, branch, matchAnyTerm);
            for (CatalogCandidate candidate : branchRows) {
                deduped.putIfAbsent(candidate.id(), candidate);
            }
        }
        if (deduped.isEmpty()) {
            return List.of();
        }
        var merged = new ArrayList<CatalogCandidate>(deduped.values());
        merged.sort(order);
        return merged.size() <= limit ? List.copyOf(merged) : List.copyOf(merged.subList(0, limit));
    }

    private List<CatalogCandidate> executePriceBranch(
            CatalogQueryMapper mapper,
            CatalogQuery catalogQuery,
            boolean wantClearance,
            boolean wantWholesale,
            SearchBranch branch,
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
                        branch.merchantId(),
                        branch.merchantIds(),
                        catalogQuery.saleMode(),
                        branch.keywordTerms(),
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
                        branch.merchantId(),
                        branch.merchantIds(),
                        catalogQuery.spuId(),
                        branch.keywordTerms(),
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

    private static ResolvedKeywordPlan resolveKeywordPlan(
            CatalogQueryMapper mapper, CatalogKeywordSearch.SearchPlan plan, String merchantId) {
        if (plan.isEmpty()) {
            return ResolvedKeywordPlan.empty();
        }
        List<List<CatalogKeywordSearch.SubGroupClause>> rawTerms = plan.toSubGroupClauses();
        if (merchantId != null) {
            MerchantSearchNamesRow names = mapper.selectActiveMerchantNamesById(merchantId);
            if (names == null) {
                return ResolvedKeywordPlan.shortCircuit();
            }
            String legalLower = names.legalName() == null ? "" : names.legalName().toLowerCase(Locale.ROOT);
            String shopLower = names.shopName() == null ? "" : names.shopName().toLowerCase(Locale.ROOT);
            var matchedSubGroups = new ArrayList<List<Set<String>>>(rawTerms.size());
            var matchedMerchants = new LinkedHashSet<String>();
            List<CatalogKeywordSearch.TermGroup> planTerms = plan.terms();
            for (int t = 0; t < planTerms.size(); t++) {
                List<List<String>> subGroups = planTerms.get(t).subGroups();
                var row = new ArrayList<Set<String>>(subGroups.size());
                for (List<String> variants : subGroups) {
                    if (matchesMerchantNames(variants, legalLower, shopLower)) {
                        row.add(Set.of(merchantId));
                        matchedMerchants.add(merchantId);
                    } else {
                        row.add(Set.of());
                    }
                }
                matchedSubGroups.add(List.copyOf(row));
            }
            return new ResolvedKeywordPlan(false, rawTerms, List.copyOf(matchedSubGroups),
                    List.copyOf(matchedMerchants));
        }
        var matchedSubGroups = new ArrayList<List<Set<String>>>(rawTerms.size());
        var allMatchedMerchants = new LinkedHashSet<String>();
        for (List<CatalogKeywordSearch.SubGroupClause> subGroups : rawTerms) {
            var row = new ArrayList<Set<String>>(subGroups.size());
            for (CatalogKeywordSearch.SubGroupClause sg : subGroups) {
                Set<String> matched = resolveMatchedMerchantIds(mapper, sg);
                row.add(matched);
                for (String mid : matched) {
                    if (allMatchedMerchants.size() < MAX_MATCHED_MERCHANTS) {
                        allMatchedMerchants.add(mid);
                    }
                }
            }
            matchedSubGroups.add(List.copyOf(row));
        }
        return new ResolvedKeywordPlan(
                false, rawTerms, List.copyOf(matchedSubGroups), List.copyOf(allMatchedMerchants));
    }

    private static boolean matchesMerchantNames(
            List<String> variants, String legalLower, String shopLower) {
        for (String variant : variants) {
            String lower = variant.toLowerCase(Locale.ROOT);
            if (legalLower.contains(lower) || shopLower.contains(lower)) {
                return true;
            }
        }
        return false;
    }

    private static Set<String> resolveMatchedMerchantIds(
            CatalogQueryMapper mapper, CatalogKeywordSearch.SubGroupClause sg) {
        var matched = new LinkedHashSet<String>();
        if (sg.mergedFulltextQuery() != null) {
            addCapped(matched, mapper.findActiveMerchantIdsByShopNameFulltext(sg.mergedFulltextQuery(), null));
            addCapped(matched, mapper.findActiveMerchantIdsByLegalNameFulltext(sg.mergedFulltextQuery(), null));
        }
        for (CatalogKeywordSearch.VariantPattern gv : sg.guardedVariants()) {
            addCapped(matched, mapper.findActiveMerchantIdsByShopNameFulltext(gv.fulltextExpr(), gv.likePattern()));
            addCapped(matched, mapper.findActiveMerchantIdsByLegalNameFulltext(gv.fulltextExpr(), gv.likePattern()));
        }
        for (String pat : sg.fallbackLikePatterns()) {
            addCapped(matched, mapper.findActiveMerchantIdsByNameLikeFallback(pat));
        }
        return matched.isEmpty() ? Set.of() : Set.copyOf(matched);
    }

    private static void addCapped(Set<String> sink, List<String> candidates) {
        if (candidates == null || candidates.isEmpty() || sink.size() >= MAX_MATCHED_MERCHANTS) {
            return;
        }
        for (String id : candidates) {
            sink.add(id);
            if (sink.size() >= MAX_MATCHED_MERCHANTS) {
                return;
            }
        }
    }

    private record SearchBranch(
            String merchantId,
            List<String> merchantIds,
            List<List<CatalogKeywordSearch.SubGroupClause>> keywordTerms) {}

    private record ResolvedKeywordPlan(
            boolean shortCircuitEmpty,
            List<List<CatalogKeywordSearch.SubGroupClause>> rawTerms,
            List<List<Set<String>>> matchedMerchantsBySubGroup,
            List<String> allMatchedMerchants) {

        private static ResolvedKeywordPlan empty() {
            return new ResolvedKeywordPlan(false, null, List.of(), List.of());
        }

        private static ResolvedKeywordPlan shortCircuit() {
            return new ResolvedKeywordPlan(true, null, List.of(), List.of());
        }

        private List<SearchBranch> buildBranches(String singleMerchantId, boolean matchAnyTerm) {
            if (rawTerms == null || rawTerms.isEmpty()) {
                return List.of(new SearchBranch(singleMerchantId, null, null));
            }
            if (singleMerchantId != null) {
                if (allMatchedMerchants.isEmpty()) {
                    return List.of(new SearchBranch(singleMerchantId, null, rawTerms));
                }
                List<List<CatalogKeywordSearch.SubGroupClause>> residual = computeResidualTerms(singleMerchantId,
                        matchAnyTerm, true);
                List<List<CatalogKeywordSearch.SubGroupClause>> effectiveTerms = residual.isEmpty() ? null : residual;
                return List.of(new SearchBranch(singleMerchantId, null, effectiveTerms));
            }
            if (allMatchedMerchants.isEmpty()) {
                return List.of(new SearchBranch(null, null, rawTerms));
            }
            var branches = new ArrayList<SearchBranch>();
            // 路 A：纯商品全文检索（不带 OR merchant_id IN，确保命中 V9 FULLTEXT 倒排索引）
            branches.add(new SearchBranch(null, null, rawTerms));
            // 路 B：按剩余商品检索子句分组的纯 merchant_id IN (...) 检索（命中商家索引）
            var merchantGroups = new LinkedHashMap<List<List<CatalogKeywordSearch.SubGroupClause>>, List<String>>();
            for (String mid : allMatchedMerchants) {
                List<List<CatalogKeywordSearch.SubGroupClause>> residual = computeResidualTerms(mid, matchAnyTerm,
                        false);
                if (residual == null) {
                    continue;
                }
                merchantGroups.computeIfAbsent(residual, ignored -> new ArrayList<>()).add(mid);
            }
            for (var entry : merchantGroups.entrySet()) {
                List<List<CatalogKeywordSearch.SubGroupClause>> residualTerms = entry.getKey().isEmpty()
                        ? null
                        : entry.getKey();
                branches.add(new SearchBranch(null, List.copyOf(entry.getValue()), residualTerms));
            }
            return List.copyOf(branches);
        }

        /**
         * 计算给定商家在扣减“商家名已命中的子组”后的剩余商品过滤子句。
         *
         * <ul>
         *   <li>返回空列表表示商家名已完全满足查询（无须商品关键词过滤）；</li>
         *   <li>返回 {@code null}（仅跨店模式）表示该商家名未对该查询产生额外覆盖（已完全包含在路 A 中）。</li>
         * </ul>
         */
        private List<List<CatalogKeywordSearch.SubGroupClause>> computeResidualTerms(
                String merchantId, boolean matchAnyTerm, boolean singleMerchantMode) {
            if (!matchAnyTerm) {
                var remainingTerms = new ArrayList<List<CatalogKeywordSearch.SubGroupClause>>();
                boolean anyDropped = false;
                for (int t = 0; t < rawTerms.size(); t++) {
                    List<CatalogKeywordSearch.SubGroupClause> groups = rawTerms.get(t);
                    List<Set<String>> matchedRow = matchedMerchantsBySubGroup.get(t);
                    var remainingGroups = new ArrayList<CatalogKeywordSearch.SubGroupClause>();
                    for (int g = 0; g < groups.size(); g++) {
                        if (matchedRow.get(g).contains(merchantId)) {
                            anyDropped = true;
                        } else {
                            remainingGroups.add(groups.get(g));
                        }
                    }
                    if (!remainingGroups.isEmpty()) {
                        remainingTerms.add(List.copyOf(remainingGroups));
                    }
                }
                if (!anyDropped) {
                    return singleMerchantMode ? rawTerms : null;
                }
                return List.copyOf(remainingTerms);
            }
            // OR 降级模式：任一短语全部子组命中商家名即整单无条件命中；否则仅保留被商家名部分满足短语的剩余子组
            var partialTerms = new ArrayList<List<CatalogKeywordSearch.SubGroupClause>>();
            var allRemainingTerms = new ArrayList<List<CatalogKeywordSearch.SubGroupClause>>();
            for (int t = 0; t < rawTerms.size(); t++) {
                List<CatalogKeywordSearch.SubGroupClause> groups = rawTerms.get(t);
                List<Set<String>> matchedRow = matchedMerchantsBySubGroup.get(t);
                var remainingGroups = new ArrayList<CatalogKeywordSearch.SubGroupClause>();
                boolean termHadDrop = false;
                for (int g = 0; g < groups.size(); g++) {
                    if (matchedRow.get(g).contains(merchantId)) {
                        termHadDrop = true;
                    } else {
                        remainingGroups.add(groups.get(g));
                    }
                }
                if (remainingGroups.isEmpty()) {
                    return List.of();
                }
                List<CatalogKeywordSearch.SubGroupClause> frozen = List.copyOf(remainingGroups);
                allRemainingTerms.add(frozen);
                if (termHadDrop) {
                    partialTerms.add(frozen);
                }
            }
            if (singleMerchantMode) {
                return List.copyOf(allRemainingTerms);
            }
            return partialTerms.isEmpty() ? null : List.copyOf(partialTerms);
        }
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
