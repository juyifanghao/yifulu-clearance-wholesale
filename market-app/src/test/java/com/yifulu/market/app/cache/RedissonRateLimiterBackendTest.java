package com.yifulu.market.app.cache;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.yifulu.market.app.spring.MarketCacheConfig;
import com.yifulu.market.domain.fulfillment.model.valobj.FulfillmentErrorCode;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.trigger.ApiRateLimiters;
import com.yifulu.market.trigger.LruRateLimiter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.redisson.api.RScript;
import org.redisson.api.RedissonClient;
import org.redisson.client.RedisException;
import org.redisson.client.codec.StringCodec;
import org.springframework.cache.CacheManager;
import org.springframework.cache.support.NoOpCacheManager;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;

class RedissonRateLimiterBackendTest {
    private static final String CLIENT_IP = "203.0.113.77";
    private static final String SECRET_LOGIN = "alice@secret.example";
    private static final String PICKUP_ACTOR = "usr_pickup_1";
    private static final String MERCHANT_ID = "mch_99";

    @Test
    void distributedMinuteWindowIsSharedAcrossTwoApiRateLimitersAndHashesKeys() {
        var clock = new MutableClock(Instant.parse("2026-12-29T08:00:00Z"));
        var stub = new StubRedisson();
        var degraded = new ArrayList<String>();
        var backend = MarketCacheConfig.createRedissonRateLimitBackend(
                stub.client, (op, cache, ex) -> degraded.add(op + ":" + cache));
        var replicaA = new ApiRateLimiters(clock, backend);
        var replicaB = new ApiRateLimiters(clock, backend);

        for (int i = 0; i < 60; i++) {
            ApiRateLimiters target = (i % 2 == 0) ? replicaA : replicaB;
            target.acquireAuthIp(CLIENT_IP);
        }
        BusinessException ipLimited = assertThrows(
                BusinessException.class, () -> replicaB.acquireAuthIp(CLIENT_IP));
        assertEquals(CommonErrorCode.RATE_LIMITED.code(), ipLimited.code());

        for (int i = 0; i < 15; i++) {
            ApiRateLimiters target = (i % 2 == 0) ? replicaA : replicaB;
            target.acquireAuthAccount(CLIENT_IP, SECRET_LOGIN);
        }
        BusinessException accountLimited = assertThrows(
                BusinessException.class, () -> replicaA.acquireAuthAccount(CLIENT_IP, SECRET_LOGIN));
        assertEquals(CommonErrorCode.RATE_LIMITED.code(), accountLimited.code());

        long epochMinute = clock.instant().getEpochSecond() / 60L;
        String expectedIpKey = "rl:m:auth_ip:" + epochMinute + ":" + sha256Hex(CLIENT_IP);
        String expectedAccountKey = "rl:m:auth_acct:" + epochMinute + ":" + sha256Hex(CLIENT_IP + "|" + SECRET_LOGIN);
        assertEquals(StringCodec.INSTANCE, stub.lastCodec.get());
        assertEquals(61L, stub.minuteCounts.get(expectedIpKey));
        assertEquals(120_000L, stub.ttlsMs.get(expectedIpKey));
        assertEquals(16L, stub.minuteCounts.get(expectedAccountKey));
        assertEquals(120_000L, stub.ttlsMs.get(expectedAccountKey));

        for (String redisKey : stub.minuteCounts.keySet()) {
            assertFalse(redisKey.contains(CLIENT_IP), "Redis key must not contain raw IP");
            assertFalse(redisKey.contains(SECRET_LOGIN), "Redis key must not contain raw login");
        }
        assertTrue(degraded.isEmpty());

        // Advancing to next minute resets quota under a new epoch-minute key
        clock.advanceSeconds(60);
        replicaA.acquireAuthIp(CLIENT_IP);
        String nextIpKey = "rl:m:auth_ip:" + (epochMinute + 1) + ":" + sha256Hex(CLIENT_IP);
        assertEquals(1L, stub.minuteCounts.get(nextIpKey));
    }

    @Test
    void slidingFailureSlotsReleaseOnSuccessAndRetainOnAuthAndPickupFailure() {
        var clock = new MutableClock(Instant.parse("2026-12-29T09:00:00Z"));
        var stub = new StubRedisson();
        var backend = MarketCacheConfig.createRedissonRateLimitBackend(stub.client);
        var replicaA = new ApiRateLimiters(clock, backend);
        var replicaB = new ApiRateLimiters(clock, backend);

        // Successful logins release their reserved slot immediately
        for (int i = 0; i < 25; i++) {
            ApiRateLimiters target = (i % 2 == 0) ? replicaA : replicaB;
            assertEquals("ok", target.executeAuthLoginProtected(SECRET_LOGIN, () -> "ok"));
        }
        String authFailKey = "rl:f:auth_acct_fail:" + sha256Hex("acct:" + SECRET_LOGIN);
        assertTrue(stub.slidingSets.getOrDefault(authFailKey, new ConcurrentHashMap<>()).isEmpty());

        // 20 auth failures across two replicas fill the shared sliding failure window
        for (int i = 0; i < 20; i++) {
            ApiRateLimiters target = (i % 2 == 0) ? replicaA : replicaB;
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> target.executeAuthLoginProtected(SECRET_LOGIN, () -> {
                        throw new BusinessException(CommonErrorCode.INVALID_CREDENTIALS);
                    }));
            assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), ex.code());
        }
        BusinessException authRateLimited = assertThrows(
                BusinessException.class,
                () -> replicaB.executeAuthLoginProtected(SECRET_LOGIN, () -> "should-not-run"));
        assertEquals(CommonErrorCode.RATE_LIMITED.code(), authRateLimited.code());
        assertEquals(305_000L, stub.ttlsMs.get(authFailKey));

        // Pickup: 7 invalid pickup failures -> 1 success releases only its own slot -> 8th failure hits limit
        for (int i = 0; i < 7; i++) {
            ApiRateLimiters target = (i % 2 == 0) ? replicaA : replicaB;
            BusinessException ex = assertThrows(
                    BusinessException.class,
                    () -> target.executePickupProtected(PICKUP_ACTOR, CLIENT_IP, MERCHANT_ID, () -> {
                        throw new BusinessException(FulfillmentErrorCode.INVALID_PICKUP_CODE);
                    }));
            assertEquals(FulfillmentErrorCode.INVALID_PICKUP_CODE.code(), ex.code());
        }
        assertEquals("picked", replicaA.executePickupProtected(PICKUP_ACTOR, CLIENT_IP, MERCHANT_ID, () -> "picked"));
        String pickupActorKey = "rl:f:pickup_actor_fail:" + sha256Hex(PICKUP_ACTOR + "|" + MERCHANT_ID);
        assertEquals(7, stub.slidingSets.get(pickupActorKey).size());

        assertThrows(
                BusinessException.class,
                () -> replicaB.executePickupProtected(PICKUP_ACTOR, CLIENT_IP, MERCHANT_ID, () -> {
                    throw new BusinessException(FulfillmentErrorCode.INVALID_PICKUP_CODE);
                }));
        BusinessException pickupLimited = assertThrows(
                BusinessException.class,
                () -> replicaA.executePickupProtected(PICKUP_ACTOR, CLIENT_IP, MERCHANT_ID, () -> "blocked"));
        assertEquals(CommonErrorCode.RATE_LIMITED.code(), pickupLimited.code());

        for (String redisKey : stub.slidingSets.keySet()) {
            assertFalse(redisKey.contains(CLIENT_IP), "Redis key must not contain raw IP");
            assertFalse(redisKey.contains(SECRET_LOGIN), "Redis key must not contain raw login");
            assertFalse(redisKey.contains(PICKUP_ACTOR), "Redis key must not contain raw actor id");
            assertFalse(redisKey.contains(MERCHANT_ID), "Redis key must not contain raw merchant id");
        }

        // Advancing past the 5-minute window expires previous failure slots
        clock.advanceSeconds(300);
        assertEquals("picked", replicaA.executePickupProtected(PICKUP_ACTOR, CLIENT_IP, MERCHANT_ID, () -> "picked"));
    }

    @Test
    void redisOutageFailsOpenToLocalLimiterRecordsMetricAndNeverLeaksKeys() {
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
                    "redisson-ratelimit-unit",
                    Map.of("market.redis.enabled", "true")));
            ctx.registerBean(RedissonClient.class, () -> stub.client);
            ctx.registerBean(CacheManager.class, NoOpCacheManager::new);
            ctx.registerBean(Clock.class, () -> clock);
            ctx.registerBean(DiagnosticLogPort.class, () -> capturingLog);
            ctx.registerBean(MeterRegistry.class, () -> meterRegistry);
            ctx.register(MarketCacheConfig.class);
            ctx.refresh();

            var backend = ctx.getBean(LruRateLimiter.RateLimitBackend.class);
            var limiters = new ApiRateLimiters(clock, backend);

            // Reserve a healthy slot, then fail Redis on release -> login still succeeds
            stub.failRelease.set(true);
            assertEquals("ok", limiters.executeAuthLoginProtected(SECRET_LOGIN, () -> "ok"));
            stub.failRelease.set(false);

            // Simulate full Redis outage -> seamlessly falls back to local LruRateLimiter & SlidingFailureBucket
            stub.failAll.set(true);
            for (int i = 0; i < 60; i++) {
                limiters.acquireAuthIp(CLIENT_IP);
            }
            BusinessException localIpLimited = assertThrows(
                    BusinessException.class, () -> limiters.acquireAuthIp(CLIENT_IP));
            assertEquals(CommonErrorCode.RATE_LIMITED.code(), localIpLimited.code());

            for (int i = 0; i < 20; i++) {
                BusinessException ex = assertThrows(
                        BusinessException.class,
                        () -> limiters.executeAuthLoginProtected(SECRET_LOGIN, () -> {
                            throw new BusinessException(CommonErrorCode.INVALID_CREDENTIALS);
                        }));
                assertEquals(CommonErrorCode.INVALID_CREDENTIALS.code(), ex.code());
            }
            BusinessException localAuthLimited = assertThrows(
                    BusinessException.class,
                    () -> limiters.executeAuthLoginProtected(SECRET_LOGIN, () -> "blocked"));
            assertEquals(CommonErrorCode.RATE_LIMITED.code(), localAuthLimited.code());

            assertEquals(61.0, meterRegistry.counter(
                    "market.cache.degraded",
                    "operation", "acquire",
                    "cache", MarketCacheConfig.RATE_LIMIT_CACHE_NAME).count());
            assertEquals(21.0, meterRegistry.counter(
                    "market.cache.degraded",
                    "operation", "reserve",
                    "cache", MarketCacheConfig.RATE_LIMIT_CACHE_NAME).count());
            assertEquals(1.0, meterRegistry.counter(
                    "market.cache.degraded",
                    "operation", "release",
                    "cache", MarketCacheConfig.RATE_LIMIT_CACHE_NAME).count());

            // 故障风暴下日志按 (operation, cache) 节流（5 秒窗口内每类操作最多 1 条 warn），且短熔断拦截后续重复访问 Redis
            assertTrue(warnEvents.size() <= 3 && !warnEvents.isEmpty(),
                    "日志节流后 83 次降级应收敛为 <=3 条 warn（release/acquire/reserve 各最多 1 条），实际: " + warnEvents.size());
            assertTrue(stub.scriptInvocations.get() <= 5,
                    "短熔断开启后不应每次请求继续打 Redis，实际脚本调用次数: " + stub.scriptInvocations.get());
            for (WarnEvent warn : warnEvents) {
                assertEquals("cache.redisson.degraded", warn.event());
                assertEquals(MarketCacheConfig.RATE_LIMIT_CACHE_NAME, warn.fields().get("cache"));
                assertTrue(warn.error() instanceof RedisException || warn.error() instanceof IllegalStateException,
                        "Expected RedisException or circuit-open IllegalStateException, got: " + warn.error());
                String serializedFields = warn.fields().toString();
                assertFalse(serializedFields.contains(CLIENT_IP), "log fields must not leak IP");
                assertFalse(serializedFields.contains(SECRET_LOGIN), "log fields must not leak login");
                assertFalse(serializedFields.contains("rl:m:"), "log fields must not leak minute key");
                assertFalse(serializedFields.contains("rl:f:"), "log fields must not leak failure key");
            }
        }
    }

    @Test
    void evalShaFallsBackToEvalOnNoScriptAndCachesLoadedSha() {
        var clock = new MutableClock(Instant.parse("2026-12-29T13:00:00Z"));
        var stub = new StubRedisson();
        var backend = MarketCacheConfig.createRedissonRateLimitBackend(stub.client);
        var limiters = new ApiRateLimiters(clock, backend);

        // 首次调用触发 evalSha -> NOSCRIPT -> eval 加载脚本；后续调用全部直接命中 evalSha
        limiters.acquireAuthIp(CLIENT_IP);
        limiters.acquireAuthIp(CLIENT_IP);
        limiters.acquireAuthIp(CLIENT_IP);

        assertEquals(1, stub.evalCalls.get(), "仅首次 NOSCRIPT 应回退 eval");
        assertEquals(3, stub.evalShaCalls.get(), "每次调用均优先走 evalSha");
    }

    private static String sha256Hex(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private record WarnEvent(String event, Map<String, Object> fields, Throwable error) {}

    private static final class StubRedisson {
        final ConcurrentHashMap<String, Long> minuteCounts = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, ConcurrentHashMap<String, Long>> slidingSets = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, Long> ttlsMs = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, String> loadedScripts = new ConcurrentHashMap<>();
        final AtomicReference<Object> lastCodec = new AtomicReference<>();
        final AtomicBoolean failAll = new AtomicBoolean();
        final AtomicBoolean failRelease = new AtomicBoolean();
        final java.util.concurrent.atomic.AtomicInteger evalCalls = new java.util.concurrent.atomic.AtomicInteger();
        final java.util.concurrent.atomic.AtomicInteger evalShaCalls = new java.util.concurrent.atomic.AtomicInteger();
        final java.util.concurrent.atomic.AtomicInteger scriptInvocations = new java.util.concurrent.atomic.AtomicInteger();
        final RedissonClient client;

        StubRedisson() {
            this.client = (RedissonClient) Proxy.newProxyInstance(
                    RedissonClient.class.getClassLoader(),
                    new Class<?>[]{RedissonClient.class},
                    (proxy, method, args) -> {
                        String name = method.getName();
                        if ("getScript".equals(name)) {
                            if (args != null && args.length >= 1) {
                                lastCodec.set(args[0]);
                            }
                            return createScriptProxy();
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

        private RScript createScriptProxy() {
            return (RScript) Proxy.newProxyInstance(
                    RScript.class.getClassLoader(),
                    new Class<?>[]{RScript.class},
                    (proxy, method, args) -> {
                        String name = method.getName();
                        if ("evalSha".equals(name) && args != null && args.length == 5) {
                            evalShaCalls.incrementAndGet();
                            scriptInvocations.incrementAndGet();
                            String sha = (String) args[1];
                            String lua = loadedScripts.get(sha);
                            if (lua == null) {
                                if (failAll.get()) {
                                    throw new RedisException("Simulated Redis outage on evalSha");
                                }
                                throw new RedisException("NOSCRIPT No matching script. Please use EVAL.");
                            }
                            return eval(lua, (List<?>) args[3], (Object[]) args[4]);
                        }
                        if ("eval".equals(name) && args != null && args.length == 5) {
                            evalCalls.incrementAndGet();
                            scriptInvocations.incrementAndGet();
                            String lua = (String) args[1];
                            loadedScripts.put(sha1Hex(lua), lua);
                            return eval(lua, (List<?>) args[3], (Object[]) args[4]);
                        }
                        if ("toString".equals(name)) {
                            return "StubRScript";
                        }
                        if ("hashCode".equals(name)) {
                            return System.identityHashCode(proxy);
                        }
                        if ("equals".equals(name)) {
                            return proxy == args[0];
                        }
                        throw new UnsupportedOperationException("Unexpected RScript call: " + name);
                    });
        }

        private Long eval(String luaScript, List<?> keys, Object[] values) {
            String key = (String) keys.get(0);
            if (luaScript.contains("'INCR'")) {
                if (failAll.get()) {
                    throw new RedisException("Simulated Redis outage on minute-window INCR");
                }
                long next = minuteCounts.merge(key, 1L, Long::sum);
                if (next == 1L) {
                    ttlsMs.put(key, Long.parseLong((String) values[0]));
                }
                return next;
            }
            if (luaScript.contains("'ZCARD'")) {
                if (failAll.get()) {
                    throw new RedisException("Simulated Redis outage on sliding reserve");
                }
                long cutoff = Long.parseLong((String) values[0]);
                long now = Long.parseLong((String) values[1]);
                int maxFailures = Integer.parseInt((String) values[2]);
                String member = (String) values[3];
                long ttlMs = Long.parseLong((String) values[4]);
                var set = slidingSets.computeIfAbsent(key, ignored -> new ConcurrentHashMap<>());
                synchronized (set) {
                    set.entrySet().removeIf(e -> e.getValue() <= cutoff);
                    if (set.size() >= maxFailures) {
                        return 0L;
                    }
                    set.put(member, now);
                    ttlsMs.put(key, ttlMs);
                    return 1L;
                }
            }
            if (luaScript.contains("'ZREM'")) {
                if (failAll.get() || failRelease.get()) {
                    throw new RedisException("Simulated Redis outage on sliding release");
                }
                String member = (String) values[0];
                var set = slidingSets.get(key);
                if (set == null) {
                    return 0L;
                }
                return set.remove(member) != null ? 1L : 0L;
            }
            throw new UnsupportedOperationException("Unexpected Lua script: " + luaScript);
        }

        private static String sha1Hex(String value) {
            try {
                byte[] digest = MessageDigest.getInstance("SHA-1")
                        .digest(value.getBytes(StandardCharsets.UTF_8));
                return HexFormat.of().formatHex(digest);
            } catch (NoSuchAlgorithmException ex) {
                throw new IllegalStateException(ex);
            }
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
