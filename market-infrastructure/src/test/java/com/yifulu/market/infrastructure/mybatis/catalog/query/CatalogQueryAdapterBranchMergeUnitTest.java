package com.yifulu.market.infrastructure.mybatis.catalog.query;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository.CatalogCandidate;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository.CatalogQuery;
import com.yifulu.market.domain.catalog.adapter.repository.CatalogReadRepository.PriceCursor;
import com.yifulu.market.domain.catalog.model.valobj.CatalogSort;
import com.yifulu.market.infrastructure.mybatis.tx.AggregateCursorQueryMapper;
import com.yifulu.market.infrastructure.mybatis.tx.TxAdapterTestFixtures;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.ibatis.session.SqlSession;
import org.junit.jupiter.api.Test;

/** 验证目录搜索 MATCH 文本分支 + 命中商家分支归并去重与价格游标分页等价性。 */
class CatalogQueryAdapterBranchMergeUnitTest {
    private static final Instant NOW = Instant.parse("2026-12-31T00:00:00Z");

    @Test
    void mergesKeywordAndMatchedMerchantBranchesWithoutDuplicatesAndPreservesPriceCursorEquivalence() {
        List<CatalogPriceIdRow> textBranchRows = List.of(
                new CatalogPriceIdRow("lot_1", 1000L),
                new CatalogPriceIdRow("lot_2", 2000L),
                new CatalogPriceIdRow("lot_3", 3000L));
        List<CatalogPriceIdRow> merchantBranchRows = List.of(
                new CatalogPriceIdRow("lot_2", 2000L),
                new CatalogPriceIdRow("lot_4", 1500L),
                new CatalogPriceIdRow("lot_5", 2500L));

        var clearanceBranchCalls = new AtomicInteger();
        CatalogQueryMapper mapper = (CatalogQueryMapper) Proxy.newProxyInstance(
                CatalogQueryMapper.class.getClassLoader(),
                new Class<?>[]{CatalogQueryMapper.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "findActiveMerchantIdsByShopNameFulltext" -> List.of("m_star");
                    case "findActiveMerchantIdsByLegalNameFulltext" -> List.of();
                    case "searchClearanceCatalogIds" -> {
                        clearanceBranchCalls.incrementAndGet();
                        @SuppressWarnings("unchecked")
                        List<String> merchantIds = (List<String>) args[3];
                        String afterId = (String) args[9];
                        int limit = (int) args[10];
                        List<CatalogPriceIdRow> source = merchantIds != null && !merchantIds.isEmpty()
                                ? merchantBranchRows
                                : textBranchRows;
                        yield source.stream()
                                .map(CatalogPriceIdRow::id)
                                .filter(id -> afterId == null || afterId.isEmpty() || id.compareTo(afterId) > 0)
                                .sorted()
                                .limit(limit)
                                .toList();
                    }
                    case "searchClearanceCatalogByPrice" -> {
                        @SuppressWarnings("unchecked")
                        List<String> merchantIds = (List<String>) args[3];
                        boolean ascending = (boolean) args[9];
                        boolean hasCursor = (boolean) args[10];
                        long cursorPrice = (long) args[11];
                        String cursorId = (String) args[12];
                        int limit = (int) args[13];
                        List<CatalogPriceIdRow> source = merchantIds != null && !merchantIds.isEmpty()
                                ? merchantBranchRows
                                : textBranchRows;
                        Comparator<CatalogPriceIdRow> cmp = ascending
                                ? Comparator.comparingLong(CatalogPriceIdRow::sortPriceCents)
                                        .thenComparing(CatalogPriceIdRow::id)
                                : Comparator.comparingLong(CatalogPriceIdRow::sortPriceCents)
                                        .reversed()
                                        .thenComparing(CatalogPriceIdRow::id, Comparator.reverseOrder());
                        yield source.stream()
                                .sorted(cmp)
                                .filter(row -> {
                                    if (!hasCursor) {
                                        return true;
                                    }
                                    int priceCmp = Long.compare(row.sortPriceCents(), cursorPrice);
                                    if (ascending) {
                                        return priceCmp > 0
                                                || (priceCmp == 0 && row.id().compareTo(cursorId) > 0);
                                    }
                                    return priceCmp < 0
                                            || (priceCmp == 0 && row.id().compareTo(cursorId) < 0);
                                })
                                .limit(limit)
                                .toList();
                    }
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        SqlSession session = stubSession(mapper);
        var adapter = TxAdapterTestFixtures.newStubCatalogQueryAdapter();

        // 1) ID 排序归并去重：lot_2 同时命中文本与商家分支，去重后按 ID 升序截断
        CatalogQuery idQuery = new CatalogQuery(
                "CLEARANCE", null, null, null, null, "星河",
                NOW, null, null, CatalogSort.DEFAULT, false, 10);
        List<String> mergedIds = adapter.searchCatalogIds(session, idQuery);
        assertEquals(List.of("lot_1", "lot_2", "lot_3", "lot_4", "lot_5"), mergedIds);
        assertEquals(2, clearanceBranchCalls.get(), "Should execute text branch + matched merchant branch");

        // 2) 价格升序归并去重 + 游标分页（每页 2 条）必须与一次性全量排序 100% 等价
        CatalogQuery fullPriceQuery = new CatalogQuery(
                "CLEARANCE", null, null, null, null, "星河",
                NOW, null, null, CatalogSort.PRICE_ASC, false, 10);
        List<CatalogCandidate> full = adapter.searchCatalogCandidates(session, fullPriceQuery);
        assertEquals(
                List.of("lot_1", "lot_4", "lot_2", "lot_5", "lot_3"),
                full.stream().map(CatalogCandidate::id).toList());

        var paged = new ArrayList<CatalogCandidate>();
        PriceCursor cursor = null;
        while (true) {
            CatalogQuery pageQuery = new CatalogQuery(
                    "CLEARANCE", null, null, null, null, "星河",
                    NOW, null, cursor, CatalogSort.PRICE_ASC, false, 2);
            List<CatalogCandidate> page = adapter.searchCatalogCandidates(session, pageQuery);
            paged.addAll(page);
            if (page.size() < 2) {
                break;
            }
            CatalogCandidate last = page.get(page.size() - 1);
            cursor = new PriceCursor(last.sortPriceCents(), last.id());
        }
        assertEquals(full, paged, "Price-cursor paginated merge must match unpaged sorted result");
        assertEquals(Set.copyOf(paged).size(), paged.size(), "Merged candidates must contain no duplicates");
        assertTrue(paged.size() == 5);
    }

    @Test
    void multiTermAndMergesResidualMerchantBranchWithoutDroppingRemainingTerm() {
        var observedBranchTermCounts = new ArrayList<String>();
        CatalogQueryMapper mapper = (CatalogQueryMapper) Proxy.newProxyInstance(
                CatalogQueryMapper.class.getClassLoader(),
                new Class<?>[]{CatalogQueryMapper.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "findActiveMerchantIdsByShopNameFulltext" -> {
                        String query = (String) args[0];
                        yield query != null && query.contains("星河") ? List.of("m_star") : List.of();
                    }
                    case "findActiveMerchantIdsByLegalNameFulltext" -> List.of();
                    case "searchClearanceCatalogIds" -> {
                        @SuppressWarnings("unchecked")
                        List<String> merchantIds = (List<String>) args[3];
                        @SuppressWarnings("unchecked")
                        List<?> keywordTerms = (List<?>) args[5];
                        int termCount = keywordTerms == null ? 0 : keywordTerms.size();
                        if (merchantIds == null) {
                            observedBranchTermCounts.add("text:" + termCount);
                            yield List.of("lot_text_1", "lot_shared");
                        }
                        observedBranchTermCounts.add("merchant:" + String.join(",", merchantIds) + ":" + termCount);
                        yield List.of("lot_shared", "lot_merchant_2");
                    }
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        var adapter = TxAdapterTestFixtures.newStubCatalogQueryAdapter();
        CatalogQuery query = new CatalogQuery(
                "CLEARANCE", null, null, null, null, "星河 卫衣",
                NOW, null, null, CatalogSort.DEFAULT, false, 10);
        List<String> ids = adapter.searchCatalogIds(stubSession(mapper), query);

        assertEquals(List.of("lot_merchant_2", "lot_shared", "lot_text_1"), ids);
        assertEquals(
                List.of("text:2", "merchant:m_star:1"),
                observedBranchTermCounts,
                "Matched merchant branch in multi-term AND must retain only residual unmatched terms");
    }

    @Test
    void singleMerchantSearchUsesPointLookupAndComputesResidualTerms() {
        var pointLookupCalls = new AtomicInteger();
        var observedSearchCalls = new ArrayList<String>();
        CatalogQueryMapper mapper = (CatalogQueryMapper) Proxy.newProxyInstance(
                CatalogQueryMapper.class.getClassLoader(),
                new Class<?>[]{CatalogQueryMapper.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "selectActiveMerchantNamesById" -> {
                        pointLookupCalls.incrementAndGet();
                        String merchantId = (String) args[0];
                        yield "m_star".equals(merchantId)
                                ? new MerchantSearchNamesRow("义乌星河服饰有限公司", "星河官方店")
                                : null;
                    }
                    case "searchClearanceCatalogIds" -> {
                        String merchantId = (String) args[2];
                        @SuppressWarnings("unchecked")
                        List<String> merchantIds = (List<String>) args[3];
                        @SuppressWarnings("unchecked")
                        List<?> keywordTerms = (List<?>) args[5];
                        int termCount = keywordTerms == null ? 0 : keywordTerms.size();
                        observedSearchCalls.add(merchantId + ":" + merchantIds + ":" + termCount);
                        yield List.of("lot_star_1");
                    }
                    default -> throw new UnsupportedOperationException("Unexpected mapper call: " + method.getName());
                });

        SqlSession session = stubSession(mapper);
        var adapter = TxAdapterTestFixtures.newStubCatalogQueryAdapter();

        // 1) 店内单店搜索：命中店铺名 "星河" 后仅保留剩余词 "卫衣"，不触发全表商家 FULLTEXT 检索
        CatalogQuery activeMerchantQuery = new CatalogQuery(
                "CLEARANCE", null, "m_star", null, null, "星河 卫衣",
                NOW, null, null, CatalogSort.DEFAULT, false, 10);
        assertEquals(List.of("lot_star_1"), adapter.searchCatalogIds(session, activeMerchantQuery));
        assertEquals(1, pointLookupCalls.get(), "Single-merchant search must use selectActiveMerchantNamesById");
        assertEquals(List.of("m_star:null:1"), observedSearchCalls);

        // 2) 非活跃/不存在商家直接短路返回空，不发商品表查询
        CatalogQuery inactiveMerchantQuery = new CatalogQuery(
                "CLEARANCE", null, "m_inactive", null, null, "星河 卫衣",
                NOW, null, null, CatalogSort.DEFAULT, false, 10);
        assertTrue(adapter.searchCatalogIds(session, inactiveMerchantQuery).isEmpty());
        assertEquals(2, pointLookupCalls.get());
        assertEquals(1, observedSearchCalls.size(), "Inactive merchant must short-circuit before catalog query");
    }

    private static SqlSession stubSession(CatalogQueryMapper mapper) {
        return (SqlSession) Proxy.newProxyInstance(
                SqlSession.class.getClassLoader(),
                new Class<?>[]{SqlSession.class},
                (proxy, method, args) -> {
                    if ("getMapper".equals(method.getName())) {
                        if (args[0] == CatalogQueryMapper.class) {
                            return mapper;
                        }
                        if (args[0] == AggregateCursorQueryMapper.class) {
                            throw new UnsupportedOperationException("AggregateCursorQueryMapper not expected");
                        }
                    }
                    throw new UnsupportedOperationException(method.getName());
                });
    }
}
