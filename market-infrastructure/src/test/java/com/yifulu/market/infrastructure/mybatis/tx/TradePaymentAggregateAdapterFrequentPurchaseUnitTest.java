package com.yifulu.market.infrastructure.mybatis.tx;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.domain.shared.ReadRepository.FrequentPurchaseListingSummary;
import com.yifulu.market.domain.shared.ReadRepository.FrequentPurchasePageSummary;
import com.yifulu.market.infrastructure.mybatis.trade.BuyerFrequentListingRow;
import com.yifulu.market.infrastructure.mybatis.trade.OrderLineSnapshotRow;
import com.yifulu.market.infrastructure.mybatis.trade.TradeOrderMapper;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.ibatis.session.SqlSession;
import org.junit.jupiter.api.Test;

/** 验证常购清单 SQL 聚合下推的最新成交单价口径与满页计数短路行为。 */
class TradePaymentAggregateAdapterFrequentPurchaseUnitTest {

    @Test
    void computesLatestUnitPriceFromLatestOrderSnapshotAndShortCircuitsCountWhenUnderLimit() {
        LocalDateTime latestAt = LocalDateTime.of(2026, 12, 30, 8, 30, 0);
        var countCalls = new AtomicInteger();

        TradeOrderMapper mapper = (TradeOrderMapper) Proxy.newProxyInstance(
                TradeOrderMapper.class.getClassLoader(),
                new Class<?>[]{TradeOrderMapper.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "selectBuyerFrequentPurchaseListings" -> List.of(
                            new BuyerFrequentListingRow("lst_ws_1", "WHOLESALE", 3, 25L, latestAt, "ord_latest_1"),
                            new BuyerFrequentListingRow("lst_ws_2", "WHOLESALE", 1, 2L, latestAt.minusDays(1),
                                    "ord_latest_2"));
                    case "countBuyerFrequentPurchaseListings" -> {
                        countCalls.incrementAndGet();
                        yield 7;
                    }
                    case "selectLatestPurchasedLineSnapshots" -> List.of(
                            new OrderLineSnapshotRow("ord_latest_1", "m_1", latestAt, "line_1", "lst_ws_1", "工业胶带",
                                    5, 4_750L),
                            new OrderLineSnapshotRow("ord_latest_2", "m_2", latestAt.minusDays(1), "line_2",
                                    "lst_ws_2", "特价样品", 2, 1L));
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        SqlSession session = stubSession(mapper);
        var adapter = TxAdapterTestFixtures.newStubTradePaymentAggregateAdapter();

        // 未满页（2 < 10）：直接用 rows.size() 作为 totalCount，跳过 countBuyerFrequentPurchaseListings
        FrequentPurchasePageSummary underLimit = adapter
                .summarizeFrequentPurchases(session, "u_buyer_1", "WHOLESALE", 10)
                .orElseThrow();
        assertEquals(0, countCalls.get(), "Must skip extra COUNT query when returned rows < limit");
        assertEquals(2, underLimit.totalCount());
        FrequentPurchaseListingSummary first = underLimit.items().get(0);
        assertEquals("lst_ws_1", first.listingId());
        assertEquals(3, first.orderCount());
        assertEquals(25, first.totalPurchasedQty());
        assertEquals(950L, first.lastUnitPriceCents(), "Latest unit price must equal goodsCents / lastQty (4750 / 5)");
        assertEquals(5, first.lastPurchasedQty());
        assertEquals(Instant.ofEpochSecond(latestAt.toEpochSecond(ZoneOffset.UTC)), first.lastPurchasedAt());
        assertEquals("m_1", first.lastMerchantId());
        assertEquals("工业胶带", first.lastTitle());

        // 整数除法为 0 时按 >= 1 分下界保护
        FrequentPurchaseListingSummary second = underLimit.items().get(1);
        assertEquals(1L, second.lastUnitPriceCents());

        // 满页（2 == 2）：触发 countBuyerFrequentPurchaseListings 返回去重总数
        FrequentPurchasePageSummary atLimit = adapter.summarizeFrequentPurchases(session, "u_buyer_1", "WHOLESALE", 2)
                .orElseThrow();
        assertEquals(1, countCalls.get(), "Must call COUNT query when returned rows == limit");
        assertEquals(7, atLimit.totalCount());
        assertTrue(atLimit.items().size() == 2);
    }

    private static SqlSession stubSession(TradeOrderMapper mapper) {
        return (SqlSession) Proxy.newProxyInstance(
                SqlSession.class.getClassLoader(),
                new Class<?>[]{SqlSession.class},
                (proxy, method, args) -> {
                    if ("getMapper".equals(method.getName()) && args[0] == TradeOrderMapper.class) {
                        return mapper;
                    }
                    throw new UnsupportedOperationException(method.getName());
                });
    }
}
