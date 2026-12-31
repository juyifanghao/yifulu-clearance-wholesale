package com.yifulu.market.app.cache;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.spring.MarketCacheConfig;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager.CachedToken;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.lang.reflect.Proxy;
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
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.redisson.api.RBucket;
import org.redisson.api.RedissonClient;
import org.redisson.client.RedisException;
import org.redisson.client.codec.StringCodec;
import org.springframework.cache.CacheManager;
import org.springframework.cache.support.NoOpCacheManager;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;

class RedissonWechatTokenStoreTest {
    private static final String CACHE_KEY = "wx_token:deadbeef0123456789abcdef";
    private static final String TOKEN_SECRET = "wx_secret_token_never_log_me_987654";

    @Test
    void roundTripPutGetAndEvictUsesStringCodecAndPositiveTtl() {
        var clock = new MutableClock(Instant.parse("2026-12-29T08:00:00Z"));
        var stub = new StubRedisson();
        var degraded = new ArrayList<String>();
        var store = MarketCacheConfig.createRedissonWechatTokenStore(
                stub.client, clock, (op, cache, ex) -> degraded.add(op + ":" + cache));

        assertTrue(store.get(CACHE_KEY).isEmpty());

        Instant expiresAt = clock.instant().plusSeconds(7200);
        store.put(CACHE_KEY, new CachedToken(TOKEN_SECRET, expiresAt));

        assertEquals(StringCodec.INSTANCE, stub.lastCodec.get());
        assertEquals(expiresAt.toEpochMilli() + "\n" + TOKEN_SECRET, stub.data.get(CACHE_KEY));
        assertEquals(Duration.ofSeconds(7200), stub.ttls.get(CACHE_KEY));

        Optional<CachedToken> loaded = store.get(CACHE_KEY);
        assertTrue(loaded.isPresent());
        assertEquals(TOKEN_SECRET, loaded.get().accessToken());
        assertEquals(expiresAt, loaded.get().expiresAt());

        store.evict(CACHE_KEY);
        assertFalse(stub.data.containsKey(CACHE_KEY));
        assertTrue(store.get(CACHE_KEY).isEmpty());
        assertTrue(degraded.isEmpty());
    }

    @Test
    void expiredTokenIsNotStoredAndExpiredRedisEntryIsEvictedOnGet() {
        var clock = new MutableClock(Instant.parse("2026-12-29T09:00:00Z"));
        var stub = new StubRedisson();
        var store = MarketCacheConfig.createRedissonWechatTokenStore(stub.client, clock);

        // Already expired token on put -> never written to Redis, evicts any prior entry
        stub.data.put(CACHE_KEY, clock.instant().plusSeconds(60).toEpochMilli() + "\nold_tok");
        store.put(CACHE_KEY, new CachedToken(TOKEN_SECRET, clock.instant()));
        assertFalse(stub.data.containsKey(CACHE_KEY));
        assertEquals(1, stub.deleteCalls.get());

        // Stored token that expires as clock advances -> evicted on get
        Instant expiresAt = clock.instant().plusSeconds(300);
        store.put(CACHE_KEY, new CachedToken(TOKEN_SECRET, expiresAt));
        clock.advanceSeconds(300);

        assertTrue(store.get(CACHE_KEY).isEmpty());
        assertFalse(stub.data.containsKey(CACHE_KEY));
        assertEquals(2, stub.deleteCalls.get());
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "no-newline-payload",
            "not-a-timestamp\ntok_abc",
            "1798531200000\n   ",
            "1798531200000\n",
            "\ntok_abc",
            "1798531200000\ntok_abc\nextra"
    })
    void malformedPayloadIsEvictedAndReturnsEmptyWithoutDegradation(String malformedPayload) {
        var clock = new MutableClock(Instant.parse("2026-12-29T10:00:00Z"));
        var stub = new StubRedisson();
        var degraded = new ArrayList<String>();
        var store = MarketCacheConfig.createRedissonWechatTokenStore(
                stub.client, clock, (op, cache, ex) -> degraded.add(op + ":" + cache));

        stub.data.put(CACHE_KEY, malformedPayload);
        assertTrue(store.get(CACHE_KEY).isEmpty());
        assertFalse(stub.data.containsKey(CACHE_KEY));
        assertEquals(1, stub.deleteCalls.get());
        assertTrue(degraded.isEmpty());
    }

    @Test
    void malformedPayloadWithFailingDeleteStillFailsOpen() {
        var clock = new MutableClock(Instant.parse("2026-12-29T10:30:00Z"));
        var stub = new StubRedisson();
        var degraded = new ArrayList<String>();
        var store = MarketCacheConfig.createRedissonWechatTokenStore(
                stub.client, clock, (op, cache, ex) -> degraded.add(op + ":" + cache));

        stub.data.put(CACHE_KEY, "corrupted-entry");
        stub.failDelete.set(true);

        assertTrue(store.get(CACHE_KEY).isEmpty());
        assertEquals(List.of("evict:" + MarketCacheConfig.WECHAT_TOKEN_CACHE_NAME), degraded);
    }

    @Test
    void remoteEvictionReturningNullClearsLocalFallbackWhenRedisHealthy() {
        var clock = new MutableClock(Instant.parse("2026-12-29T11:00:00Z"));
        var stub = new StubRedisson();
        var store = MarketCacheConfig.createRedissonWechatTokenStore(stub.client, clock);

        store.put(CACHE_KEY, new CachedToken(TOKEN_SECRET, clock.instant().plusSeconds(3600)));
        // Simulate another replica deleting the key from Redis
        stub.data.remove(CACHE_KEY);

        // 本地短读缓存 15s 过期后回源 Redis，感知远端清理并同步清空本地兜底
        clock.advanceSeconds(15);
        assertTrue(store.get(CACHE_KEY).isEmpty());

        // Subsequent outage must not resurrect the remotely evicted token
        stub.failAll.set(true);
        assertTrue(store.get(CACHE_KEY).isEmpty());
    }

    @Test
    void localShortReadCacheAvoidsRedisRoundTripAndNeverExceedsTokenExpiry() {
        var clock = new MutableClock(Instant.parse("2026-12-29T11:30:00Z"));
        var stub = new StubRedisson();
        var store = MarketCacheConfig.createRedissonWechatTokenStore(stub.client, clock);

        // 1. 写入后 15s 内重复 get 直接命中本地读缓存，不访问 Redis
        store.put(CACHE_KEY, new CachedToken(TOKEN_SECRET, clock.instant().plusSeconds(600)));
        assertEquals(0, stub.getCalls.get());
        assertEquals(TOKEN_SECRET, store.get(CACHE_KEY).orElseThrow().accessToken());
        assertEquals(TOKEN_SECRET, store.get(CACHE_KEY).orElseThrow().accessToken());
        assertEquals(0, stub.getCalls.get());

        // 2. 15s 过期后回源 Redis 1 次并重新续期本地读缓存
        clock.advanceSeconds(15);
        assertEquals(TOKEN_SECRET, store.get(CACHE_KEY).orElseThrow().accessToken());
        assertEquals(1, stub.getCalls.get());

        // 3. 当 token 剩余有效期小于 15s（例如 5s）时，本地缓存严格不超过 expiresAt
        store.put(CACHE_KEY, new CachedToken("short_lived_tok", clock.instant().plusSeconds(5)));
        clock.advanceSeconds(4);
        assertEquals("short_lived_tok", store.get(CACHE_KEY).orElseThrow().accessToken());
        clock.advanceSeconds(1);
        assertTrue(store.get(CACHE_KEY).isEmpty(), "绝不可返回已过期的本地缓存 token");
    }

    @Test
    void getFreshBypassesLocalReadCacheRefreshesOnHitAndClearsOnMiss() {
        var clock = new MutableClock(Instant.parse("2026-12-29T11:45:00Z"));
        var stub = new StubRedisson();
        var store = MarketCacheConfig.createRedissonWechatTokenStore(stub.client, clock);

        // 本实例先写入旧 token，填充 15s 本地读缓存
        store.put(CACHE_KEY, new CachedToken("tok_old_instance_a", clock.instant().plusSeconds(3600)));
        assertEquals("tok_old_instance_a", store.get(CACHE_KEY).orElseThrow().accessToken());
        assertEquals(0, stub.getCalls.get());

        // 模拟另一实例已将新 token 写入 Redis（此时仍在 15s 本地缓存窗口内）
        Instant freshExp = clock.instant().plusSeconds(7200);
        stub.data.put(CACHE_KEY, freshExp.toEpochMilli() + "\ntok_new_instance_b");

        // 普通 get 仍命中本地读缓存；getFresh 必须绕过本地读缓存直接回源 Redis 并刷新本地读缓存
        assertEquals("tok_old_instance_a", store.get(CACHE_KEY).orElseThrow().accessToken());
        assertEquals(0, stub.getCalls.get());

        Optional<CachedToken> fresh = store.getFresh(CACHE_KEY);
        assertTrue(fresh.isPresent());
        assertEquals("tok_new_instance_b", fresh.get().accessToken());
        assertEquals(1, stub.getCalls.get());

        // 刷新后普通 get 立刻读到新 token（不额外打 Redis）
        assertEquals("tok_new_instance_b", store.get(CACHE_KEY).orElseThrow().accessToken());
        assertEquals(1, stub.getCalls.get());

        // 若远端 Redis 已清理该键，getFresh 必须同步清空本地读缓存与兜底
        stub.data.remove(CACHE_KEY);
        assertTrue(store.getFresh(CACHE_KEY).isEmpty());
        assertEquals(2, stub.getCalls.get());
        assertTrue(store.get(CACHE_KEY).isEmpty());
        assertEquals(3, stub.getCalls.get());
    }

    @Test
    void redisOutageFailsOpenToLocalFallbackLogsWarningIncrementsMetricAndNeverLeaksSecrets() {
        var clock = new MutableClock(Instant.parse("2026-12-29T12:00:00Z"));
        var stub = new StubRedisson();
        var warnEvents = Collections.synchronizedList(new ArrayList<WarnEvent>());
        var meterRegistry = new SimpleMeterRegistry();

        DiagnosticLogPort capturingLog = new DiagnosticLogPort() {
            @Override
            public void info(String event, Map<String, Object> fields) {
            }

            @Override
            public void warn(String event, Map<String, Object> fields, Throwable error) {
                warnEvents.add(new WarnEvent(event, fields, error));
            }

            @Override
            public void error(String event, Map<String, Object> fields, Throwable error) {
            }
        };

        try (var ctx = new AnnotationConfigApplicationContext()) {
            ctx.getEnvironment().getPropertySources().addFirst(new MapPropertySource(
                    "redisson-token-unit",
                    Map.of("market.redis.enabled", "true")));
            ctx.registerBean(RedissonClient.class, () -> stub.client);
            ctx.registerBean(CacheManager.class, NoOpCacheManager::new);
            ctx.registerBean(Clock.class, () -> clock);
            ctx.registerBean(DiagnosticLogPort.class, () -> capturingLog);
            ctx.registerBean(MeterRegistry.class, () -> meterRegistry);
            ctx.register(MarketCacheConfig.class);
            ctx.refresh();

            var tokenStore = ctx.getBean(WechatAccessTokenManager.TokenStore.class);
            assertInstanceOf(WechatAccessTokenManager.TokenStore.class, tokenStore);

            Instant t1Exp = clock.instant().plusSeconds(3600);
            tokenStore.put(CACHE_KEY, new CachedToken(TOKEN_SECRET, t1Exp));

            // 推进时钟越过本地短读缓存窗口，触发回源 Redis 故障并 Fail-Open 返回本地兜底
            clock.advanceSeconds(15);
            stub.failAll.set(true);
            Optional<CachedToken> fallbackHit = tokenStore.get(CACHE_KEY);
            assertTrue(fallbackHit.isPresent());
            assertEquals(TOKEN_SECRET, fallbackHit.get().accessToken());

            // Simulate Redis outage during put -> local cache & fallback update immediately
            String refreshedToken = "wx_refreshed_secret_never_log_654321";
            Instant t2Exp = clock.instant().plusSeconds(7200);
            tokenStore.put(CACHE_KEY, new CachedToken(refreshedToken, t2Exp));
            clock.advanceSeconds(15);
            assertEquals(refreshedToken, tokenStore.get(CACHE_KEY).orElseThrow().accessToken());

            // Simulate Redis outage during evict -> local cache & fallback cleared immediately
            tokenStore.evict(CACHE_KEY);
            assertTrue(tokenStore.get(CACHE_KEY).isEmpty());

            assertEquals(3.0, meterRegistry.counter(
                    "market.cache.degraded",
                    "operation", "get",
                    "cache", MarketCacheConfig.WECHAT_TOKEN_CACHE_NAME).count());
            assertEquals(1.0, meterRegistry.counter(
                    "market.cache.degraded",
                    "operation", "put",
                    "cache", MarketCacheConfig.WECHAT_TOKEN_CACHE_NAME).count());
            assertEquals(1.0, meterRegistry.counter(
                    "market.cache.degraded",
                    "operation", "evict",
                    "cache", MarketCacheConfig.WECHAT_TOKEN_CACHE_NAME).count());

            // 故障风暴下日志按 (operation, cache) 节流（5s 内每类操作最多 1 条 warn，5 次降级收敛为 <=3 条）
            assertTrue(warnEvents.size() <= 3 && !warnEvents.isEmpty(),
                    "Expected <=3 throttled warn events, got: " + warnEvents.size());
            for (WarnEvent warn : warnEvents) {
                assertEquals("cache.redisson.degraded", warn.event());
                assertEquals(MarketCacheConfig.WECHAT_TOKEN_CACHE_NAME, warn.fields().get("cache"));
                assertTrue(warn.error() instanceof RedisException || warn.error() instanceof IllegalStateException,
                        "Expected RedisException or circuit-open IllegalStateException, got: " + warn.error());
                String serializedFields = warn.fields().toString();
                assertFalse(serializedFields.contains(TOKEN_SECRET), "log fields must not leak token");
                assertFalse(serializedFields.contains(refreshedToken), "log fields must not leak refreshed token");
                assertFalse(serializedFields.contains(CACHE_KEY), "log fields must not leak cache key");
            }
        }
    }

    private record WarnEvent(String event, Map<String, Object> fields, Throwable error) {}

    private static final class StubRedisson {
        final ConcurrentHashMap<String, String> data = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, Duration> ttls = new ConcurrentHashMap<>();
        final AtomicReference<Object> lastCodec = new AtomicReference<>();
        final AtomicInteger getCalls = new AtomicInteger();
        final AtomicInteger deleteCalls = new AtomicInteger();
        final AtomicBoolean failAll = new AtomicBoolean();
        final AtomicBoolean failDelete = new AtomicBoolean();
        final RedissonClient client;

        StubRedisson() {
            this.client = (RedissonClient) Proxy.newProxyInstance(
                    RedissonClient.class.getClassLoader(),
                    new Class<?>[]{RedissonClient.class},
                    (proxy, method, args) -> {
                        String name = method.getName();
                        if ("getBucket".equals(name)) {
                            String key = (String) args[0];
                            if (args.length >= 2) {
                                lastCodec.set(args[1]);
                            }
                            return createBucketProxy(key);
                        }
                        if ("shutdown".equals(name)) {
                            return null;
                        }
                        if ("toString".equals(name)) {
                            return "StubRedissonClient";
                        }
                        if ("hashCode".equals(name)) {
                            return System.identityHashCode(proxy);
                        }
                        if ("equals".equals(name)) {
                            return proxy == args[0];
                        }
                        throw new UnsupportedOperationException("Unexpected RedissonClient call: " + name);
                    });
        }

        @SuppressWarnings("unchecked")
        private RBucket<String> createBucketProxy(String key) {
            return (RBucket<String>) Proxy.newProxyInstance(
                    RBucket.class.getClassLoader(),
                    new Class<?>[]{RBucket.class},
                    (proxy, method, args) -> {
                        String name = method.getName();
                        if ("get".equals(name)) {
                            getCalls.incrementAndGet();
                            if (failAll.get()) {
                                throw new RedisException("Simulated Redis outage on get");
                            }
                            return data.get(key);
                        }
                        if ("set".equals(name) && args != null && args.length == 2) {
                            if (failAll.get()) {
                                throw new RedisException("Simulated Redis outage on set");
                            }
                            data.put(key, (String) args[0]);
                            ttls.put(key, (Duration) args[1]);
                            return null;
                        }
                        if ("delete".equals(name)) {
                            deleteCalls.incrementAndGet();
                            if (failAll.get() || failDelete.get()) {
                                throw new RedisException("Simulated Redis outage on delete");
                            }
                            ttls.remove(key);
                            return data.remove(key) != null;
                        }
                        if ("toString".equals(name)) {
                            return "StubRBucket(" + key + ")";
                        }
                        if ("hashCode".equals(name)) {
                            return System.identityHashCode(proxy);
                        }
                        if ("equals".equals(name)) {
                            return proxy == args[0];
                        }
                        throw new UnsupportedOperationException("Unexpected RBucket call: " + name);
                    });
        }
    }

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advanceSeconds(long seconds) {
            this.current = this.current.plusSeconds(seconds);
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
}
