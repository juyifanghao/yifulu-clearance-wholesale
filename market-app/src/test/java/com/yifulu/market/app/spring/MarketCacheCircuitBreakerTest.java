package com.yifulu.market.app.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.github.benmanes.caffeine.cache.Caffeine;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.redisson.api.RMapCache;
import org.redisson.api.RedissonClient;
import org.redisson.client.RedisException;
import org.springframework.cache.Cache;
import org.springframework.cache.support.NoOpCache;
import org.springframework.cache.support.SimpleValueWrapper;

class MarketCacheCircuitBreakerTest {

    @Test
    @SuppressWarnings("unchecked")
    void circuitBreakingCacheDoesNotOpenBreakerOnBusinessOrValueRetrievalException() {
        var nowNanos = new AtomicLong(1_000_000L);
        var breaker = new MarketCacheConfig.FailOpenCircuitBreaker(TimeUnit.SECONDS.toNanos(5), nowNanos::get);
        var degraded = new ArrayList<String>();
        Cache delegate = mock(Cache.class);
        when(delegate.getName()).thenReturn(MarketCacheNames.CATALOG_DETAIL);

        Callable<String> notFoundLoader = () -> {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        };
        when(delegate.get(eq("missing-wrapped"), any(Callable.class)))
                .thenThrow(new Cache.ValueRetrievalException(
                        "missing-wrapped", notFoundLoader, new BusinessException(CommonErrorCode.NOT_FOUND)));
        when(delegate.get(eq("missing-direct"), any(Callable.class)))
                .thenThrow(new BusinessException(CommonErrorCode.NOT_FOUND));

        var cache = new MarketCacheConfig.CircuitBreakingCache(
                delegate, breaker, (op, name, ex) -> degraded.add(op + ":" + name));

        assertThrows(Cache.ValueRetrievalException.class, () -> cache.get("missing-wrapped", notFoundLoader));
        assertFalse(breaker.isOpen(), "ValueRetrievalException 绝不可触发全局 Redis 熔断器");

        assertThrows(BusinessException.class, () -> cache.get("missing-direct", notFoundLoader));
        assertFalse(breaker.isOpen(), "BusinessException 绝不可触发全局 Redis 熔断器");
        assertTrue(degraded.isEmpty());

        when(delegate.get(eq("redis-down"), any(Callable.class)))
                .thenThrow(new RedisException("Simulated Redis connection refused"));
        assertThrows(RedisException.class, () -> cache.get("redis-down", () -> "fallback"));
        assertTrue(breaker.isOpen(), "真实 Redis 故障必须打开熔断器");
    }

    @Test
    void failOpenCircuitBreakerHandlesNanoTimeWrapAroundAndZeroSentinel() {
        long cooldown = 100L;
        // 1. nanoTime 回绕：Long.MAX_VALUE - 10 + 100 溢出为负数，仍需正确判定熔断开启与到期
        var wrapClock = new AtomicLong(Long.MAX_VALUE - 10L);
        var wrapBreaker = new MarketCacheConfig.FailOpenCircuitBreaker(cooldown, wrapClock::get);
        wrapBreaker.recordFailure();
        assertTrue(wrapBreaker.isOpen(), "nanoTime 跨越 Long.MAX_VALUE 回绕时熔断器必须保持开启");

        wrapClock.set(Long.MAX_VALUE - 10L + 99L);
        assertTrue(wrapBreaker.isOpen());

        wrapClock.set(Long.MAX_VALUE - 10L + 100L);
        assertFalse(wrapBreaker.isOpen(), "冷却期满后熔断器必须自动关闭");

        // 2. 哨兵值碰撞：now + cooldown == 0L 时规避 0L 哨兵值
        var zeroClock = new AtomicLong(-cooldown);
        var zeroBreaker = new MarketCacheConfig.FailOpenCircuitBreaker(cooldown, zeroClock::get);
        zeroBreaker.recordFailure();
        assertTrue(zeroBreaker.isOpen(), "until 恰好为 0L 时必须规避哨兵碰撞并保持开启");

        zeroClock.set(0L);
        assertTrue(zeroBreaker.isOpen());

        zeroClock.set(1L);
        assertFalse(zeroBreaker.isOpen());
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void redissonCacheManagerReusesWrappedAndNoOpCachesDuringOpenCircuit() {
        var nowNanos = new AtomicLong(10_000L);
        var breaker = new MarketCacheConfig.FailOpenCircuitBreaker(TimeUnit.SECONDS.toNanos(5), nowNanos::get);
        var degraded = new ArrayList<String>();
        RedissonClient redisson = mock(RedissonClient.class);
        RMapCache mapCache = mock(RMapCache.class);
        when(redisson.getMapCache(any(String.class))).thenReturn(mapCache);

        var manager = MarketCacheConfig.createRedissonCacheManager(
                redisson, (op, name, ex) -> degraded.add(op + ":" + name), breaker);

        // 先正常解析并缓存 wrappedCache
        Cache first = manager.getCache(MarketCacheNames.SHOP);
        assertTrue(first instanceof MarketCacheConfig.CircuitBreakingCache);

        // 熔断开启后，再次 getCache(SHOP) 应直接复用已有 CircuitBreakingCache，不重复分配也不刷 resolve 降级事件
        breaker.recordFailure();
        Cache duringOutage = manager.getCache(MarketCacheNames.SHOP);
        assertSame(first, duringOutage);
        assertTrue(degraded.isEmpty(), "已包装缓存命中 wrappedCaches 时不应刷 resolve 降级事件");

        // 未曾解析过的缓存名在熔断期复用同一 NoOpCache 实例
        Cache noOp1 = manager.getCache(MarketCacheNames.CATEGORIES);
        Cache noOp2 = manager.getCache(MarketCacheNames.CATEGORIES);
        assertTrue(noOp1 instanceof NoOpCache);
        assertSame(noOp1, noOp2, "熔断期对同一未解析缓存名应复用 NoOpCache 实例");
        assertEquals(2, degraded.size());
    }

    @Test
    void twoLevelCacheAbsorbsHotReadsInL1SupportsSingleflightPubSubInvalidationAndRecoveryFlush() {
        var nowNanos = new AtomicLong(1_000L);
        var breaker = new MarketCacheConfig.FailOpenCircuitBreaker(100L, nowNanos::get);
        var degraded = new ArrayList<String>();
        Cache l2 = mock(Cache.class);
        when(l2.getName()).thenReturn(MarketCacheNames.PORTAL_HOME);
        when(l2.get("home-v1")).thenReturn(new SimpleValueWrapper("payload-1"));

        var l1 = Caffeine.newBuilder().maximumSize(16).expireAfterWrite(Duration.ofSeconds(10)).build();
        RedissonClient redisson = mock(RedissonClient.class);
        var bus = new MarketCacheConfig.L1InvalidationBus(redisson, Map.of(MarketCacheNames.PORTAL_HOME, l1));
        var cache = new MarketCacheConfig.CircuitBreakingCache(
                l2, breaker, (op, name, ex) -> degraded.add(op + ":" + name), l1, bus);

        // 1. 首次读走 L2 并回填 L1；二次读直接命中 L1 不触碰 L2
        assertEquals("payload-1", cache.get("home-v1").get());
        assertEquals("payload-1", cache.get("home-v1").get());
        verify(l2, times(1)).get("home-v1");

        // 2. 兄弟节点 Pub/Sub 失效消息精准清除本地 L1
        bus.handleMessage("other-node\nE\n" + MarketCacheNames.PORTAL_HOME + "\nhome-v1");
        assertNull(l1.getIfPresent("home-v1"));

        // 3. sync singleflight 路径：仅调用一次 loader，写入 L2 与 L1，且 BusinessException 不触发熔断
        var loads = new AtomicInteger();
        when(l2.get("k-sync")).thenReturn(null);
        assertEquals("val-sync", cache.get("k-sync", () -> {
            loads.incrementAndGet();
            return "val-sync";
        }));
        assertEquals("val-sync", cache.get("k-sync", () -> {
            loads.incrementAndGet();
            return "val-sync-2";
        }));
        assertEquals(1, loads.get());
        verify(l2, times(1)).put("k-sync", "val-sync");

        when(l2.get("k-not-found")).thenReturn(null);
        assertThrows(Cache.ValueRetrievalException.class, () -> cache.get("k-not-found", () -> {
            throw new BusinessException(CommonErrorCode.NOT_FOUND);
        }));
        assertFalse(breaker.isOpen(), "BusinessException 在 L1/L2 路径下也不应触发熔断");

        // 4. 熔断恢复后首次请求前自动清空本地 L1，防止分区期残留陈旧副本
        breaker.recordFailure();
        nowNanos.addAndGet(200L);
        assertFalse(breaker.isOpen());
        when(l2.get("k-sync")).thenReturn(new SimpleValueWrapper("val-fresh-after-recovery"));
        assertEquals("val-fresh-after-recovery", cache.get("k-sync").get());
    }
}
