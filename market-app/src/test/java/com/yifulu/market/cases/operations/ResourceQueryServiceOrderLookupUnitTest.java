package com.yifulu.market.cases.operations;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.cases.identity.ReadAccessPolicy;
import com.yifulu.market.cases.shared.CaseSupport;
import com.yifulu.market.domain.shared.ReadRepository;
import com.yifulu.market.domain.shared.Repository;
import com.yifulu.market.domain.shared.UnitOfWork;
import com.yifulu.market.domain.trade.model.aggregate.TradeOrder;
import com.yifulu.market.infrastructure.persistence.MemoryUnitOfWork;
import com.yifulu.market.verification.MarketTestWorld;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.jupiter.api.Test;

/** 验证 ResourceQueryService 对 ord_ 订单号的主键直查短路与模糊关键词扫描批次数上限。 */
class ResourceQueryServiceOrderLookupUnitTest {

    @Test
    void exactOrderIdLookupUsesDirectFindWithoutScanningAndRespectsScope() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            TradeOrder order = f.order(offer.id(), 1);
            var findOrderCalls = new AtomicInteger();
            var newestPageCalls = new AtomicInteger();
            UnitOfWork spyUow = spyingReadOnlyUnitOfWork(f.db, findOrderCalls, newestPageCalls);
            var support = new CaseSupport(spyUow, f.json, f.s.security(), f.time, f.s.settings());
            var service = new ResourceQueryService(support, new ReadAccessPolicy(support));

            ReadPage hit = service.list(
                    MarketTestWorld.SELLER, "orders", "merchant", f.merchant.id(), null,
                    null, null, null, null, order.id(), false, v -> v);
            assertEquals(1, hit.items().size());
            assertNull(hit.nextCursor());
            assertEquals(1, findOrderCalls.get(), "ord_ lookup must use direct tx.find(TradeOrder.class, id)");
            assertEquals(0, newestPageCalls.get(), "ord_ lookup must not scan queryNewestPage");

            // 带非空 cursor 时直接返回空页，不重复返回单条命中
            ReadPage afterCursor = service.list(
                    MarketTestWorld.SELLER, "orders", "merchant", f.merchant.id(), null,
                    "cursor_1", null, null, null, order.id(), false, v -> v);
            assertTrue(afterCursor.items().isEmpty());
            assertNull(afterCursor.nextCursor());
            assertEquals(1, findOrderCalls.get());
        }
    }

    @Test
    void shortOrderIdPrefixFallsBackToScanAndRecallsMatchingOrder() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            TradeOrder order = f.order(offer.id(), 1);
            String shortPrefix = order.id().substring(0, Math.min(10, order.id().length()));
            assertTrue(shortPrefix.startsWith("ord_") && shortPrefix.length() < order.id().length());

            var findOrderCalls = new AtomicInteger();
            var newestPageCalls = new AtomicInteger();
            UnitOfWork spyUow = spyingReadOnlyUnitOfWork(f.db, findOrderCalls, newestPageCalls);
            var support = new CaseSupport(spyUow, f.json, f.s.security(), f.time, f.s.settings());
            var service = new ResourceQueryService(support, new ReadAccessPolicy(support));

            ReadPage hit = service.list(
                    MarketTestWorld.SELLER, "orders", "merchant", f.merchant.id(), null,
                    null, null, null, null, shortPrefix, false, v -> v);
            assertEquals(1, hit.items().size(), "Short ord_ prefix must fall back to scan and recall matching order");
            assertEquals(order.id(), ((TradeOrder) hit.items().get(0)).id());
            assertEquals(1, findOrderCalls.get(), "Short ord_ prefix attempts direct find before fallback");
            assertTrue(newestPageCalls.get() >= 1, "Short ord_ prefix must fall back to queryNewestPage scan");
        }
    }

    @Test
    void nonExistentFullUuidOrderIdShortCircuitsEmptyWithoutScanning() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 10);
            f.order(offer.id(), 1);
            String missingFullUuidOrderId = "ord_550e8400e29b41d4a716446655440000";

            var findOrderCalls = new AtomicInteger();
            var newestPageCalls = new AtomicInteger();
            UnitOfWork spyUow = spyingReadOnlyUnitOfWork(f.db, findOrderCalls, newestPageCalls);
            var support = new CaseSupport(spyUow, f.json, f.s.security(), f.time, f.s.settings());
            var service = new ResourceQueryService(support, new ReadAccessPolicy(support));

            ReadPage miss = service.list(
                    MarketTestWorld.SELLER, "orders", "merchant", f.merchant.id(), null,
                    null, null, null, null, missingFullUuidOrderId, false, v -> v);
            assertTrue(miss.items().isEmpty());
            assertNull(miss.nextCursor());
            assertEquals(1, findOrderCalls.get(), "Full 32-hex ord_ lookup uses single direct find");
            assertEquals(0, newestPageCalls.get(), "Full 32-hex ord_ miss must short-circuit without scanning");
        }
    }

    @Test
    void fuzzyKeywordOrderScanStopsAtMaxScanBatches() {
        try (var f = new MarketTestWorld()) {
            var offer = f.offer(1, 1, 500);
            TradeOrder sample = f.order(offer.id(), 1);

            var newestPageCalls = new AtomicInteger();
            UnitOfWork infinitePageUow = new MemoryUnitOfWork.DelegatingUnitOfWork(f.db) {
                @Override
                public <T> T readOnly(Function<ReadRepository, T> work) {
                    return f.db.readOnly(tx -> work.apply((ReadRepository) Proxy.newProxyInstance(
                            ReadRepository.class.getClassLoader(),
                            new Class<?>[]{ReadRepository.class},
                            (proxy, method, args) -> {
                                if ("queryNewestPage".equals(method.getName()) && args[0] == TradeOrder.class) {
                                    int batch = newestPageCalls.incrementAndGet();
                                    Repository.Query q = (Repository.Query) args[1];
                                    var entries = new ArrayList<ReadRepository.NewestEntry<TradeOrder>>(q.limit());
                                    for (int i = 0; i < q.limit(); i++) {
                                        entries.add(new ReadRepository.NewestEntry<>(
                                                sample, 1000L, "1000:ord_fake_" + batch + "_" + i));
                                    }
                                    return new ReadRepository.NewestPage<>(
                                            entries, "1000:ord_fake_" + batch + "_next");
                                }
                                return method.invoke(tx, args);
                            })));
                }
            };
            var support = new CaseSupport(infinitePageUow, f.json, f.s.security(), f.time, f.s.settings());
            var service = new ResourceQueryService(support, new ReadAccessPolicy(support));

            ReadPage page = service.list(
                    MarketTestWorld.SELLER, "orders", "merchant", f.merchant.id(), null,
                    null, null, null, null, "不存在的关键字", false, v -> v);
            assertTrue(page.items().isEmpty());
            assertEquals(10, newestPageCalls.get(), "Fuzzy keyword order scan must cap at MAX_SCAN_BATCHES (10)");
        }
    }

    private static UnitOfWork spyingReadOnlyUnitOfWork(
            UnitOfWork delegate, AtomicInteger findOrderCalls, AtomicInteger newestPageCalls) {
        return new MemoryUnitOfWork.DelegatingUnitOfWork(delegate) {
            @Override
            public <T> T readOnly(Function<ReadRepository, T> work) {
                return delegate.readOnly(tx -> work.apply((ReadRepository) Proxy.newProxyInstance(
                        ReadRepository.class.getClassLoader(),
                        new Class<?>[]{ReadRepository.class},
                        (proxy, method, args) -> {
                            if ("find".equals(method.getName()) && args[0] == TradeOrder.class) {
                                findOrderCalls.incrementAndGet();
                            } else if ("queryNewestPage".equals(method.getName()) && args[0] == TradeOrder.class) {
                                newestPageCalls.incrementAndGet();
                            }
                            return method.invoke(tx, args);
                        })));
            }
        };
    }
}
