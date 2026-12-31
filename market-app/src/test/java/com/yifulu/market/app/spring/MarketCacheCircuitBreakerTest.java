package com.yifulu.market.app.spring;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.github.benmanes.caffeine.cache.Caffeine;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager;
import com.yifulu.market.trigger.LruRateLimiter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.redisson.api.RBucket;
import org.redisson.api.RMapCache;
import org.redisson.api.RScript;
import org.redisson.api.RedissonClient;
import org.redisson.client.RedisException;
import org.redisson.client.codec.StringCodec;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.cache.support.SimpleValueWrapper;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;

class MarketCacheCircuitBreakerTest {

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advance(Duration duration) {
            this.current = this.current.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void circuitBreakingCacheDoesNotOpenBreakerOnBusinessOrValueRetrievalException() {
        var clock = new MutableClock(Instant.parse("2026-12-31T00:00:00Z"));
        CircuitBreaker breaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER, clock);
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

        for (int i = 0; i < 5; i++) {
            assertThrows(Cache.ValueRetrievalException.class, () -> cache.get("missing-wrapped", notFoundLoader));
            assertThrows(BusinessException.class, () -> cache.get("missing-direct", notFoundLoader));
        }
        assertEquals(CircuitBreaker.State.CLOSED, breaker.getState(),
                "ValueRetrievalException 与 BusinessException 绝不可触发目录缓存熔断器");
        assertEquals(0, breaker.getMetrics().getNumberOfFailedCalls());
        assertTrue(degraded.isEmpty());

        when(delegate.get(eq("redis-down"), any(Callable.class)))
                .thenThrow(new RedisException("Simulated Redis connection refused"));
        for (int i = 0; i < MarketCacheConfig.CIRCUIT_MINIMUM_NUMBER_OF_CALLS; i++) {
            assertThrows(RedisException.class, () -> cache.get("redis-down", () -> "fallback"));
        }
        assertEquals(CircuitBreaker.State.OPEN, breaker.getState(), "达到最小样本且失败率超阈值后真实 Redis 故障必须打开熔断器");
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void threeRedisDomainsArePhysicallyIsolatedAndRegisterMicrometerMetrics() {
        var clock = new MutableClock(Instant.parse("2026-12-31T01:00:00Z"));
        var meterRegistry = new SimpleMeterRegistry();
        RedissonClient redisson = mock(RedissonClient.class);

        RMapCache mapCache = mock(RMapCache.class);
        when(redisson.getMapCache(anyString())).thenReturn(mapCache);
        when(mapCache.get(any())).thenThrow(new RedisException("Simulated catalog cache timeout"));

        RScript script = mock(RScript.class);
        when(redisson.getScript(StringCodec.INSTANCE)).thenReturn(script);
        when(script.evalSha(
                eq(RScript.Mode.READ_WRITE), anyString(), eq(RScript.ReturnType.INTEGER), anyList(), any()))
                .thenReturn(1L);

        RBucket tokenBucket = mock(RBucket.class);
        when(redisson.getBucket(eq("wx_token:app1"), eq(StringCodec.INSTANCE))).thenReturn(tokenBucket);
        Instant expiresAt = clock.instant().plusSeconds(3600);
        when(tokenBucket.get()).thenReturn(expiresAt.toEpochMilli() + "\nwx_live_token_1");

        try (var ctx = new AnnotationConfigApplicationContext()) {
            ctx.getEnvironment().getPropertySources().addFirst(new MapPropertySource(
                    "redis-three-domain-isolation",
                    Map.of("market.redis.enabled", "true")));
            ctx.registerBean(RedissonClient.class, () -> redisson);
            ctx.registerBean(Clock.class, () -> clock);
            ctx.registerBean(MeterRegistry.class, () -> meterRegistry);
            ctx.register(MarketCacheConfig.class);
            ctx.refresh();

            CircuitBreakerRegistry cbRegistry = ctx.getBean(CircuitBreakerRegistry.class);
            CacheManager cacheManager = ctx.getBean(CacheManager.class);
            LruRateLimiter.RateLimitBackend rateLimitBackend = ctx.getBean(LruRateLimiter.RateLimitBackend.class);
            WechatAccessTokenManager.TokenStore tokenStore = ctx.getBean(WechatAccessTokenManager.TokenStore.class);

            CircuitBreaker cacheBreaker = cbRegistry.circuitBreaker(MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER);
            CircuitBreaker rateLimiterBreaker = cbRegistry.circuitBreaker(MarketCacheConfig.REDIS_RATE_LIMITER_BREAKER);
            CircuitBreaker wechatTokenBreaker = cbRegistry.circuitBreaker(MarketCacheConfig.REDIS_WECHAT_TOKEN_BREAKER);

            // 1. Micrometer 指标必须为三个独立域全部注册
            for (String breakerName : List.of(
                    MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER,
                    MarketCacheConfig.REDIS_RATE_LIMITER_BREAKER,
                    MarketCacheConfig.REDIS_WECHAT_TOKEN_BREAKER)) {
                Gauge closedGauge = meterRegistry.find("resilience4j.circuitbreaker.state")
                        .tag("name", breakerName)
                        .tag("state", "closed")
                        .gauge();
                assertNotNull(closedGauge, "Missing Micrometer state gauge for " + breakerName);
                assertEquals(1.0, closedGauge.value(), "Initial closed gauge must be 1 for " + breakerName);
                assertNotNull(
                        meterRegistry.find("resilience4j.circuitbreaker.buffered.calls")
                                .tag("name", breakerName)
                                .gauge(),
                        "Missing Micrometer buffered.calls gauge for " + breakerName);
            }

            // 2. 触发目录缓存域连续故障直至 OPEN
            Cache detailCache = cacheManager.getCache(MarketCacheNames.CATALOG_DETAIL);
            assertNotNull(detailCache);
            for (int i = 0; i < MarketCacheConfig.CIRCUIT_MINIMUM_NUMBER_OF_CALLS + 1; i++) {
                try {
                    detailCache.get("lot-" + i);
                } catch (RedisException ignored) {
                    // Expected on pre-trip calls; subsequent calls fail-open and return null
                }
            }
            assertEquals(CircuitBreaker.State.OPEN, cacheBreaker.getState(), "目录缓存域必须进入 OPEN");
            Gauge openGauge = meterRegistry.find("resilience4j.circuitbreaker.state")
                    .tag("name", MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER)
                    .tag("state", "open")
                    .gauge();
            assertNotNull(openGauge);
            assertEquals(1.0, openGauge.value(), "目录缓存域 Micrometer open 状态指标必须为 1");

            // 3. 限流域与微信 Token 域完全物理隔离，保持 CLOSED 并正常访问 Redis
            assertEquals(CircuitBreaker.State.CLOSED, rateLimiterBreaker.getState(), "目录缓存熔断绝不可影响限流域");
            assertEquals(CircuitBreaker.State.CLOSED, wechatTokenBreaker.getState(), "目录缓存熔断绝不可影响微信 Token 域");
            assertTrue(rateLimitBackend.tryAcquireMinuteWindow("auth_ip", "198.51.100.8", 12345L, 60));
            Optional<WechatAccessTokenManager.CachedToken> token = tokenStore.get("wx_token:app1");
            assertTrue(token.isPresent());
            assertEquals("wx_live_token_1", token.get().accessToken());
            assertEquals(CircuitBreaker.State.CLOSED, rateLimiterBreaker.getState());
            assertEquals(CircuitBreaker.State.CLOSED, wechatTokenBreaker.getState());
        }
    }

    @Test
    void rateLimiterBusinessExceptionNeverTripsCircuitBreaker() {
        var clock = new MutableClock(Instant.parse("2026-12-31T02:00:00Z"));
        CircuitBreaker breaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_RATE_LIMITER_BREAKER, clock);
        var degraded = new ArrayList<String>();
        RedissonClient redisson = mock(RedissonClient.class);
        RScript script = mock(RScript.class);
        when(redisson.getScript(StringCodec.INSTANCE)).thenReturn(script);
        // Lua 返回 0 表示触发业务限流（Redis 本身健康）
        when(script.evalSha(
                eq(RScript.Mode.READ_WRITE), anyString(), eq(RScript.ReturnType.INTEGER), anyList(),
                any(), any(), any(), any(), any()))
                .thenReturn(0L);

        var backend = MarketCacheConfig.createRedissonRateLimitBackend(
                redisson, (op, cache, ex) -> degraded.add(op + ":" + cache), breaker);

        for (int i = 0; i < 6; i++) {
            BusinessException limited = assertThrows(
                    BusinessException.class,
                    () -> backend.tryReserveFailureSlot("auth_acct_fail", "acct:alice", 10_000L, 60_000L, 5));
            assertEquals(CommonErrorCode.RATE_LIMITED.code(), limited.code());
        }
        assertThrows(
                BusinessException.class,
                () -> backend.tryReserveFailureSlot("auth_acct_fail", "acct:alice", 10_000L, 60_000L, 0));

        assertEquals(CircuitBreaker.State.CLOSED, breaker.getState(), "限流命中属于正常业务语义，绝不可触发限流域熔断");
        assertEquals(0, breaker.getMetrics().getNumberOfFailedCalls());
        assertEquals(6, breaker.getMetrics().getNumberOfSuccessfulCalls());
        assertTrue(degraded.isEmpty());
    }

    @Test
    void halfOpenPermitsSingleProbeOnlyToPreventThunderingHerdAndFlushesStaleL1OnRecovery() throws Exception {
        var clock = new MutableClock(Instant.parse("2026-12-31T03:00:00Z"));
        CircuitBreaker breaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER, clock);
        var degraded = Collections.synchronizedList(new ArrayList<String>());

        Cache l2 = mock(Cache.class);
        when(l2.getName()).thenReturn(MarketCacheNames.PORTAL_HOME);
        var l1 = Caffeine.newBuilder().maximumSize(16).expireAfterWrite(Duration.ofMinutes(5)).build();
        RedissonClient redisson = mock(RedissonClient.class);
        var bus = new MarketCacheConfig.L1InvalidationBus(redisson, Map.of(MarketCacheNames.PORTAL_HOME, l1));
        var cache = new MarketCacheConfig.CircuitBreakingCache(
                l2, breaker, (op, name, ex) -> degraded.add(op + ":" + name), l1, bus);

        // 先写入一条本地 L1 缓存模拟分区前热数据
        l1.put("k-stale", "stale-before-outage");

        // 连续 3 次 Redis 故障触发 OPEN
        when(l2.get("k-down")).thenThrow(new RedisException("Redis down"));
        for (int i = 0; i < MarketCacheConfig.CIRCUIT_MINIMUM_NUMBER_OF_CALLS; i++) {
            assertThrows(RedisException.class, () -> cache.get("k-down"));
        }
        assertEquals(CircuitBreaker.State.OPEN, breaker.getState());

        // 冷却期未满（4s < 5s）保持 OPEN，直接降级不触碰 Redis
        clock.advance(Duration.ofSeconds(4));
        assertNull(cache.get("k-still-open"));
        verify(l2, never()).get("k-still-open");
        assertEquals(CircuitBreaker.State.OPEN, breaker.getState());

        // 冷却期满（+2s，总计 6s > 5s）：进入 HALF_OPEN 且仅放行单个探针，第二个并发请求被立即挡回
        clock.advance(Duration.ofSeconds(2));
        var probeEntered = new CountDownLatch(1);
        var releaseProbe = new CountDownLatch(1);
        when(l2.get("k-probe")).thenAnswer(invocation -> {
            probeEntered.countDown();
            assertTrue(releaseProbe.await(5, TimeUnit.SECONDS));
            return new SimpleValueWrapper("probe-ok");
        });

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<Cache.ValueWrapper> probeFuture = pool.submit(() -> cache.get("k-probe"));
            assertTrue(probeEntered.await(5, TimeUnit.SECONDS), "单探针必须被放行触达 L2");
            assertEquals(CircuitBreaker.State.HALF_OPEN, breaker.getState(), "冷却结束后单探针在途时熔断器必须处于 HALF_OPEN");

            // 探针在途期间，第二个并发请求不得打穿 Redis（防惊群）
            assertNull(cache.get("k-herd"));
            verify(l2, never()).get("k-herd");

            // 放行单探针成功返回 -> HALF_OPEN 转 CLOSED，并立即清理分区期残留的 k-stale 本地 L1 副本
            releaseProbe.countDown();
            assertEquals("probe-ok", probeFuture.get(5, TimeUnit.SECONDS).get());
            assertEquals(CircuitBreaker.State.CLOSED, breaker.getState());
            assertNull(l1.getIfPresent("k-stale"), "探针成功恢复 CLOSED 后必须主动清空本地 L1 过期副本");
            assertEquals("probe-ok", l1.getIfPresent("k-probe"));
        } finally {
            releaseProbe.countDown();
            pool.shutdownNow();
        }

        // 再验证通过 Caffeine compute (get(key, Callable)) 恢复时不会发生递归更新且同样安全清空本地 L1
        l1.put("k-stale-2", "stale-v2");
        breaker.transitionToOpenState();
        clock.advance(Duration.ofSeconds(6));
        when(l2.get("k-sync-probe")).thenReturn(new SimpleValueWrapper("fresh-via-sync"));
        assertEquals("fresh-via-sync", cache.get("k-sync-probe", () -> "should-not-load"));
        assertEquals(CircuitBreaker.State.CLOSED, breaker.getState());
        assertNull(l1.getIfPresent("k-stale-2"), "sync singleflight 恢复路径也必须安全清空本地 L1 过期副本且无递归异常");
        assertEquals("fresh-via-sync", l1.getIfPresent("k-sync-probe"));
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void redissonCacheManagerReusesWrappedAndNoOpCachesDuringOpenCircuit() {
        var clock = new MutableClock(Instant.parse("2026-12-31T04:00:00Z"));
        CircuitBreaker breaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER, clock);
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
        breaker.transitionToOpenState();
        Cache duringOutage = manager.getCache(MarketCacheNames.SHOP);
        assertSame(first, duringOutage);
        assertTrue(degraded.isEmpty(), "已包装缓存命中 wrappedCaches 时不应刷 resolve 降级事件");

        // 已知目录缓存名在熔断期返回并复用本地 Caffeine L1 降级视图（保留单飞防击穿，绝不完全旁路 L1）
        Cache fallback1 = manager.getCache(MarketCacheNames.CATEGORIES);
        Cache fallback2 = manager.getCache(MarketCacheNames.CATEGORIES);
        assertTrue(fallback1 instanceof MarketCacheConfig.LocalOnlyFallbackCache,
                "已知目录缓存熔断期必须保留本地 Caffeine L1 降级视图");
        assertSame(fallback1, fallback2, "熔断期对同一已知目录缓存名应复用 LocalOnlyFallbackCache 实例");
        var fallbackLoads = new AtomicInteger();
        assertEquals("cat-list-v1", fallback1.get("all", () -> {
            fallbackLoads.incrementAndGet();
            return "cat-list-v1";
        }));
        assertEquals("cat-list-v1", fallback1.get("all", () -> {
            fallbackLoads.incrementAndGet();
            return "cat-list-v2";
        }));
        assertEquals(1, fallbackLoads.get(), "LocalOnlyFallbackCache 必须支持 get(key, Callable) Singleflight 防击穿");

        // 未知动态缓存名在熔断期仍回退并复用 NoOpCache 实例
        Cache noOp1 = manager.getCache("unknown-dynamic-cache");
        Cache noOp2 = manager.getCache("unknown-dynamic-cache");
        assertTrue(noOp1 instanceof org.springframework.cache.support.NoOpCache);
        assertSame(noOp1, noOp2, "熔断期对同一未知动态缓存名应复用 NoOpCache 实例");
        assertEquals(4, degraded.size());

        // 冷却结束后 Redis 恢复，已知目录缓存可正常升级为完整 CircuitBreakingCache
        clock.advance(Duration.ofSeconds(6));
        Cache recovered = manager.getCache(MarketCacheNames.CATEGORIES);
        assertTrue(recovered instanceof MarketCacheConfig.CircuitBreakingCache);
    }

    @Test
    @SuppressWarnings({"unchecked", "rawtypes"})
    void halfOpenProbeErrorNeverLocksBreakerAndPostSuccessFailureNeverDoubleRecords() {
        var clock = new MutableClock(Instant.parse("2026-12-31T06:00:00Z"));
        CircuitBreaker cacheBreaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER, clock);
        Cache l2 = mock(Cache.class);
        when(l2.getName()).thenReturn(MarketCacheNames.CATALOG_DETAIL);
        var cache = new MarketCacheConfig.CircuitBreakingCache(l2, cacheBreaker, (op, name, ex) -> {
        });

        // 1. 目录缓存 HALF_OPEN 唯一探针抛 Error（模拟 Netty OutOfDirectMemoryError）：
        //    必须完成记账转回 OPEN，绝不可永久锁死在 HALF_OPEN
        cacheBreaker.transitionToOpenState();
        clock.advance(Duration.ofSeconds(6));
        when(l2.get("k-oom")).thenThrow(new AssertionError("Simulated OutOfDirectMemoryError"));
        assertThrows(AssertionError.class, () -> cache.get("k-oom"));
        assertEquals(CircuitBreaker.State.OPEN, cacheBreaker.getState(),
                "HALF_OPEN 探针抛 Error 后必须退出 HALF_OPEN，绝不可永久锁死");

        // 再次冷却期满后，正常探针可顺利恢复 CLOSED
        clock.advance(Duration.ofSeconds(6));
        when(l2.get("k-ok")).thenReturn(new SimpleValueWrapper("v-ok"));
        assertEquals("v-ok", cache.get("k-ok").get());
        assertEquals(CircuitBreaker.State.CLOSED, cacheBreaker.getState());

        // 2. 限流域与微信 Token 域 HALF_OPEN 唯一探针抛 Error 同样绝不锁死
        CircuitBreaker rlBreaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_RATE_LIMITER_BREAKER, clock);
        RedissonClient rlRedisson = mock(RedissonClient.class);
        RScript rlScript = mock(RScript.class);
        when(rlRedisson.getScript(StringCodec.INSTANCE)).thenReturn(rlScript);
        when(rlScript.evalSha(
                eq(RScript.Mode.READ_WRITE), anyString(), eq(RScript.ReturnType.INTEGER), anyList(), any()))
                .thenThrow(new AssertionError("Simulated Netty direct memory error"))
                .thenReturn(1L);
        var rlBackend = MarketCacheConfig.createRedissonRateLimitBackend(rlRedisson, (op, name, ex) -> {
        }, rlBreaker);
        rlBreaker.transitionToOpenState();
        clock.advance(Duration.ofSeconds(6));
        assertThrows(AssertionError.class, () -> rlBackend.tryAcquireMinuteWindow("auth_ip", "1.2.3.4", 1L, 60));
        assertEquals(CircuitBreaker.State.OPEN, rlBreaker.getState());
        clock.advance(Duration.ofSeconds(6));
        assertTrue(rlBackend.tryAcquireMinuteWindow("auth_ip", "1.2.3.4", 1L, 60));
        assertEquals(CircuitBreaker.State.CLOSED, rlBreaker.getState());

        CircuitBreaker wxBreaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_WECHAT_TOKEN_BREAKER, clock);
        RedissonClient wxRedisson = mock(RedissonClient.class);
        RBucket wxBucket = mock(RBucket.class);
        when(wxRedisson.getBucket(eq("wx:k"), eq(StringCodec.INSTANCE))).thenReturn(wxBucket);
        when(wxBucket.get())
                .thenThrow(new AssertionError("Simulated Netty Error"))
                .thenReturn(clock.instant().plusSeconds(3600).toEpochMilli() + "\ntok_ok");
        var wxStore = MarketCacheConfig.createRedissonWechatTokenStore(wxRedisson, clock, (op, name, ex) -> {
        }, wxBreaker);
        wxBreaker.transitionToOpenState();
        clock.advance(Duration.ofSeconds(6));
        assertThrows(AssertionError.class, () -> wxStore.getFresh("wx:k"));
        assertEquals(CircuitBreaker.State.OPEN, wxBreaker.getState());
        clock.advance(Duration.ofSeconds(6));
        assertEquals("tok_ok", wxStore.getFresh("wx:k").orElseThrow().accessToken());
        assertEquals(CircuitBreaker.State.CLOSED, wxBreaker.getState());

        // 3. onSuccess 后置逻辑（如 L1 put）抛异常绝不可对同一许可触发二次 onError 记账
        CircuitBreaker postBreaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER, clock);
        Cache healthyL2 = mock(Cache.class);
        when(healthyL2.getName()).thenReturn(MarketCacheNames.SHOP);
        when(healthyL2.get("shop-1")).thenReturn(new SimpleValueWrapper("shop-payload"));
        com.github.benmanes.caffeine.cache.Cache<Object, Object> failingL1 = mock(
                com.github.benmanes.caffeine.cache.Cache.class);
        when(failingL1.getIfPresent("shop-1")).thenReturn(null);
        doThrow(new IllegalStateException("Simulated L1 write failure")).when(failingL1).put("shop-1", "shop-payload");
        var postCache = new MarketCacheConfig.CircuitBreakingCache(
                healthyL2, postBreaker, (op, name, ex) -> {
                }, failingL1, null);

        assertThrows(IllegalStateException.class, () -> postCache.get("shop-1"));
        assertEquals(1, postBreaker.getMetrics().getNumberOfSuccessfulCalls(), "Redis 成功调用应且仅应记 1 次成功");
        assertEquals(0, postBreaker.getMetrics().getNumberOfFailedCalls(), "onSuccess 后置 L1 异常绝不可触发二次 onError 记账");
    }

    @Test
    void putIfAbsentUsesSinglePermitDelegatesAtomicallyAndPutNullInvalidatesLocalL1() {
        var clock = new MutableClock(Instant.parse("2026-12-31T07:00:00Z"));
        CircuitBreaker breaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER, clock);
        var degraded = new ArrayList<String>();
        Cache l2 = mock(Cache.class);
        when(l2.getName()).thenReturn(MarketCacheNames.CATALOG_DETAIL);
        var l1 = Caffeine.newBuilder().maximumSize(16).expireAfterWrite(Duration.ofMinutes(5)).build();
        var cache = new MarketCacheConfig.CircuitBreakingCache(
                l2, breaker, (op, name, ex) -> degraded.add(op + ":" + name), l1, null);

        // 1. putIfAbsent 写入新值：单次许可原子委托 delegate.putIfAbsent，并回填 L1
        when(l2.putIfAbsent("k-new", "v-new")).thenReturn(null);
        assertNull(cache.putIfAbsent("k-new", "v-new"));
        assertEquals("v-new", l1.getIfPresent("k-new"));
        verify(l2, times(1)).putIfAbsent("k-new", "v-new");
        verify(l2, never()).get("k-new");
        verify(l2, never()).put("k-new", "v-new");
        assertEquals(1, breaker.getMetrics().getNumberOfSuccessfulCalls(), "putIfAbsent 必须仅消耗单次熔断许可");

        // 2. putIfAbsent 命中旧值：返回旧值并回填 L1，仅消耗单次许可
        when(l2.putIfAbsent("k-exists", "v-candidate")).thenReturn(new SimpleValueWrapper("v-existing"));
        assertEquals("v-existing", cache.putIfAbsent("k-exists", "v-candidate").get());
        assertEquals("v-existing", l1.getIfPresent("k-exists"));
        assertEquals(2, breaker.getMetrics().getNumberOfSuccessfulCalls());

        // 3. put(key, null) 必须立即失效本节点 L1，防止残留旧值
        cache.put("k-new", null);
        assertNull(l1.getIfPresent("k-new"), "put(key, null) 必须清理本地 L1 旧值");
        verify(l2, times(1)).put("k-new", null);

        // 4. Redis 异常时 putIfAbsent Fail-Open 仅记一次降级且不盲目覆盖 L1 已有值
        l1.put("k-err", "keep-l1");
        when(l2.putIfAbsent("k-err", "overwrite")).thenThrow(new RedisException("Simulated Redis error"));
        assertEquals("keep-l1", cache.putIfAbsent("k-err", "overwrite").get());
        assertEquals("keep-l1", l1.getIfPresent("k-err"));
        assertEquals(List.of("putIfAbsent:" + MarketCacheNames.CATALOG_DETAIL), degraded);

        // 5. OPEN 状态下 putIfAbsent Fail-Open 走 localL1.putIfAbsent 兜底、不触碰 L2、不盲目覆盖
        degraded.clear();
        breaker.transitionToOpenState();
        assertEquals("keep-l1", cache.putIfAbsent("k-err", "overwrite-open").get());
        assertEquals("keep-l1", l1.getIfPresent("k-err"));
        assertNull(cache.putIfAbsent("k-open-new", "v-open"));
        assertEquals("v-open", l1.getIfPresent("k-open-new"));
        verify(l2, never()).putIfAbsent("k-open-new", "v-open");
        assertEquals(2, degraded.size());
    }

    @Test
    void twoLevelCacheAbsorbsHotReadsInL1SupportsSingleflightPubSubInvalidationAndRecoveryFlush() {
        var clock = new MutableClock(Instant.parse("2026-12-31T05:00:00Z"));
        CircuitBreaker breaker = MarketCacheConfig.createRedisCircuitBreaker(
                MarketCacheConfig.REDIS_CATALOG_CACHE_BREAKER, clock);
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
        assertEquals(CircuitBreaker.State.CLOSED, breaker.getState(), "BusinessException 在 L1/L2 路径下也不应触发熔断");

        // 4. 熔断开启 -> 冷却结束 -> 探针成功恢复 CLOSED 后自动清空本地 L1，防止分区期残留陈旧副本
        breaker.transitionToOpenState();
        clock.advance(Duration.ofSeconds(6));
        when(l2.get("k-probe-health")).thenReturn(new SimpleValueWrapper("ok"));
        assertEquals("ok", cache.get("k-probe-health").get());
        assertEquals(CircuitBreaker.State.CLOSED, breaker.getState());
        assertNull(l1.getIfPresent("k-sync"), "恢复 CLOSED 后本地 L1 过期副本必须已被清空");

        when(l2.get("k-sync")).thenReturn(new SimpleValueWrapper("val-fresh-after-recovery"));
        assertEquals("val-fresh-after-recovery", cache.get("k-sync").get());
    }
}
