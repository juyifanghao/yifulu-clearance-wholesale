package com.yifulu.market.app.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import java.util.ArrayList;
import java.util.concurrent.Callable;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.redisson.api.RMapCache;
import org.redisson.api.RedissonClient;
import org.redisson.client.RedisException;
import org.springframework.cache.Cache;
import org.springframework.cache.support.NoOpCache;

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
}
