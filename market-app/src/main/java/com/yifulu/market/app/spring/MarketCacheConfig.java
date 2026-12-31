package com.yifulu.market.app.spring;

import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JavaType;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.jsontype.BasicPolymorphicTypeValidator;
import com.fasterxml.jackson.databind.jsontype.PolymorphicTypeValidator;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.fasterxml.jackson.module.paramnames.ParameterNamesModule;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager;
import com.yifulu.market.infrastructure.security.Crypto;
import com.yifulu.market.trigger.LruRateLimiter;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.github.resilience4j.micrometer.tagged.TaggedCircuitBreakerMetrics;
import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import org.redisson.Redisson;
import org.redisson.api.EvictionMode;
import org.redisson.api.NameMapper;
import org.redisson.api.RBucket;
import org.redisson.api.RScript;
import org.redisson.api.RTopic;
import org.redisson.api.RedissonClient;
import org.redisson.client.codec.Codec;
import org.redisson.client.codec.StringCodec;
import org.redisson.codec.JsonJacksonCodec;
import org.redisson.config.Config;
import org.redisson.config.SingleServerConfig;
import org.redisson.spring.cache.CacheConfig;
import org.redisson.spring.cache.RedissonSpringCacheManager;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.data.redis.RedisProperties;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.cache.annotation.CachingConfigurer;
import org.springframework.cache.annotation.EnableCaching;
import org.springframework.cache.interceptor.CacheErrorHandler;
import org.springframework.cache.support.NoOpCache;
import org.springframework.cache.support.SimpleValueWrapper;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;

/**
 * 标准 Spring Cache + Redisson 装配配置。
 *
 * <ul>
 *   <li>默认 {@code REDIS_ENABLED=false} 时回退至 Spring 官方 {@code CaffeineCache} + {@code SimpleCacheManager}
 *       有界进程内缓存，单测与无 Redis 环境零外部连接且仍享有热点目录/首屏缓存保护；</li>
 *   <li>开启 {@code REDIS_ENABLED=true} 时启用 {@code lazyInitialization=true}（启动期 Redis 不可达也不阻断容器启动）、
 *       收敛线程池以适配容器 {@code pids_limit: 256}、配置严格类白名单 JSON 编解码器与各缓存区 LRU 容量上限；</li>
 *   <li>通过 Spring 官方 {@link CacheErrorHandler} 实现统一 Fail-Open 降级，并上报 Micrometer {@code market.cache.degraded} 指标。</li>
 * </ul>
 */
@Configuration
@EnableCaching(proxyTargetClass = true, order = Ordered.LOWEST_PRECEDENCE - 5)
@EnableConfigurationProperties({RedisProperties.class, MarketCacheConfig.MarketRedisProperties.class})
public class MarketCacheConfig implements CachingConfigurer {
    public static final int CATEGORIES_MAX_SIZE = 32;
    public static final int SHOP_MAX_SIZE = 1_000;
    public static final int CATALOG_DETAIL_MAX_SIZE = 5_000;
    public static final int CATALOG_LIST_MAX_SIZE = 2_000;
    public static final int PORTAL_HOME_MAX_SIZE = 16;
    public static final String WECHAT_TOKEN_CACHE_NAME = "wechatAccessToken";
    public static final String RATE_LIMIT_CACHE_NAME = "rateLimiter";
    public static final String REDIS_CATALOG_CACHE_BREAKER = "redis-catalog-cache";
    public static final String REDIS_RATE_LIMITER_BREAKER = "redis-rate-limiter";
    public static final String REDIS_WECHAT_TOKEN_BREAKER = "redis-wechat-token";
    static final String L1_INVALIDATION_TOPIC = "cache:l1-inval";

    static final int CIRCUIT_SLIDING_WINDOW_SIZE = 10;
    static final int CIRCUIT_MINIMUM_NUMBER_OF_CALLS = 3;
    static final float CIRCUIT_FAILURE_RATE_THRESHOLD = 50.0f;
    static final Duration CIRCUIT_WAIT_DURATION_IN_OPEN_STATE = Duration.ofSeconds(5);
    static final int CIRCUIT_PERMITTED_CALLS_IN_HALF_OPEN = 1;

    private static final Duration CATEGORIES_L1_TTL = Duration.ofSeconds(30);
    private static final Duration SHOP_L1_TTL = Duration.ofSeconds(15);
    private static final Duration CATALOG_DETAIL_L1_TTL = Duration.ofSeconds(5);
    private static final Duration CATALOG_LIST_L1_TTL = Duration.ofSeconds(5);
    private static final Duration PORTAL_HOME_L1_TTL = Duration.ofSeconds(5);

    private static final int REDISSON_THREADS = 4;
    private static final int REDISSON_NETTY_THREADS = 4;
    private static final int REDISSON_SUB_POOL_SIZE = 4;
    private static final long WARN_LOG_THROTTLE_NANOS = TimeUnit.SECONDS.toNanos(5);
    private static final Pattern SAFE_PREFIX_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{1,64}$");

    private final ObjectProvider<DiagnosticLogPort> logProvider;
    private final ObjectProvider<MeterRegistry> meterRegistryProvider;
    private final ConcurrentHashMap<String, AtomicLong> lastWarnLogNanosByKey = new ConcurrentHashMap<>();

    public MarketCacheConfig(
            ObjectProvider<DiagnosticLogPort> logProvider,
            ObjectProvider<MeterRegistry> meterRegistryProvider) {
        this.logProvider = logProvider;
        this.meterRegistryProvider = meterRegistryProvider;
    }

    @ConfigurationProperties(prefix = "market.redis")
    public static class MarketRedisProperties {
        private boolean enabled = false;
        private String keyPrefix = "yifulu:cache:";
        private int poolMax = 16;
        private int retryAttempts = 0;

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public String getKeyPrefix() {
            return keyPrefix;
        }

        public void setKeyPrefix(String keyPrefix) {
            this.keyPrefix = keyPrefix;
        }

        public int getPoolMax() {
            return poolMax;
        }

        public void setPoolMax(int poolMax) {
            this.poolMax = poolMax;
        }

        public int getRetryAttempts() {
            return retryAttempts;
        }

        public void setRetryAttempts(int retryAttempts) {
            this.retryAttempts = retryAttempts;
        }
    }

    @Bean(destroyMethod = "shutdown")
    @ConditionalOnProperty(name = "market.redis.enabled", havingValue = "true")
    @ConditionalOnMissingBean(RedissonClient.class)
    RedissonClient redissonClient(
            RedisProperties redisProperties,
            MarketRedisProperties marketRedisProperties,
            ObjectProvider<MarketEnvironment> marketEnvProvider) {
        boolean liveMode = marketEnvProvider.getIfAvailable() != null && marketEnvProvider.getIfAvailable().live();
        return createRedissonClient(redisProperties, marketRedisProperties, liveMode);
    }

    public static RedissonClient createRedissonClient(
            RedisProperties redisProperties, MarketRedisProperties marketRedisProperties, boolean liveMode) {
        String host = redisProperties.getHost() == null ? "" : redisProperties.getHost().strip();
        if (host.isEmpty()) {
            throw new IllegalArgumentException("REDIS_HOST must be set when REDIS_ENABLED=true");
        }
        int port = redisProperties.getPort();
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("REDIS_PORT must be in range [1, 65535]");
        }
        int database = redisProperties.getDatabase();
        if (database < 0 || database > 15) {
            throw new IllegalArgumentException("REDIS_DATABASE must be in range [0, 15]");
        }
        String password = trimToNull(redisProperties.getPassword());
        if (liveMode && password == null) {
            throw new IllegalArgumentException("REDIS_PASSWORD must be set when REDIS_ENABLED=true in LIVE_MODE");
        }
        String username = trimToNull(redisProperties.getUsername());
        int timeoutMs = redisProperties.getTimeout() == null
                ? 300
                : (int) Math.max(50L, Math.min(10_000L, redisProperties.getTimeout().toMillis()));
        int poolMax = marketRedisProperties.getPoolMax();
        if (poolMax < 2 || poolMax > 256) {
            throw new IllegalArgumentException("REDIS_POOL_MAX must be in range [2, 256]");
        }
        String prefix = normalizePrefix(marketRedisProperties.getKeyPrefix());
        boolean ssl = redisProperties.getSsl() != null && redisProperties.getSsl().isEnabled();
        String scheme = ssl ? "rediss://" : "redis://";

        Config config = new Config();
        config.setLazyInitialization(true);
        config.setThreads(REDISSON_THREADS);
        config.setNettyThreads(REDISSON_NETTY_THREADS);
        config.setCodec(createCacheCodec());
        int retryAttempts = Math.max(0, Math.min(3, marketRedisProperties.getRetryAttempts()));
        SingleServerConfig single = config.useSingleServer()
                .setAddress(scheme + host + ":" + port)
                .setDatabase(database)
                .setTimeout(timeoutMs)
                .setConnectTimeout(timeoutMs)
                .setRetryAttempts(retryAttempts)
                .setRetryInterval(100)
                .setConnectionPoolSize(poolMax)
                .setConnectionMinimumIdleSize(Math.min(2, poolMax))
                .setSubscriptionConnectionPoolSize(REDISSON_SUB_POOL_SIZE)
                .setSubscriptionConnectionMinimumIdleSize(1)
                .setNameMapper(new PrefixNameMapper(prefix));
        if (username != null) {
            single.setUsername(username);
        }
        if (password != null) {
            single.setPassword(password);
        }
        return Redisson.create(config);
    }

    /**
     * 构造受严格类型白名单约束且兼容滚动升级字段演进的 JSON 编解码器：
     * <ul>
     *   <li>仅放行 {@code com.yifulu.market.} / {@code java.util.} / {@code java.time.}，阻断任意类反序列化攻击面；</li>
     *   <li>启用 {@code FAIL_ON_UNKNOWN_PROPERTIES=false} 与字段名自描述 JSON，避免滚动发布增删字段引发二进制错位；</li>
     *   <li>支持 Java 17 {@code record} 与 {@code sealed interface CatalogItemView} 多态还原，且对不可变集合安全反序列化。</li>
     * </ul>
     */
    public static Codec createCacheCodec() {
        ObjectMapper mapper = new ObjectMapper();
        mapper.registerModule(new JavaTimeModule());
        mapper.registerModule(new ParameterNamesModule());
        mapper.disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        mapper.configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);
        return new StrictDomainJsonJacksonCodec(mapper);
    }

    @Bean
    @ConditionalOnMissingBean(CircuitBreakerRegistry.class)
    CircuitBreakerRegistry redisCircuitBreakerRegistry(
            ObjectProvider<Clock> clockProvider,
            ObjectProvider<MeterRegistry> meterRegistryProvider) {
        return createRedisCircuitBreakerRegistry(
                clockProvider.getIfAvailable(Clock::systemUTC),
                meterRegistryProvider.getIfAvailable());
    }

    static CircuitBreakerConfig defaultRedisCircuitBreakerConfig(Clock clock) {
        Clock effectiveClock = clock != null ? clock : Clock.systemUTC();
        return CircuitBreakerConfig.custom()
                .clock(effectiveClock)
                .slidingWindowType(CircuitBreakerConfig.SlidingWindowType.COUNT_BASED)
                .slidingWindowSize(CIRCUIT_SLIDING_WINDOW_SIZE)
                .minimumNumberOfCalls(CIRCUIT_MINIMUM_NUMBER_OF_CALLS)
                .failureRateThreshold(CIRCUIT_FAILURE_RATE_THRESHOLD)
                .waitDurationInOpenState(CIRCUIT_WAIT_DURATION_IN_OPEN_STATE)
                .permittedNumberOfCallsInHalfOpenState(CIRCUIT_PERMITTED_CALLS_IN_HALF_OPEN)
                .automaticTransitionFromOpenToHalfOpenEnabled(false)
                .ignoreExceptions(BusinessException.class, Cache.ValueRetrievalException.class)
                .build();
    }

    static CircuitBreakerRegistry createRedisCircuitBreakerRegistry(Clock clock, MeterRegistry meterRegistry) {
        CircuitBreakerRegistry registry = CircuitBreakerRegistry.of(defaultRedisCircuitBreakerConfig(clock));
        registry.circuitBreaker(REDIS_CATALOG_CACHE_BREAKER);
        registry.circuitBreaker(REDIS_RATE_LIMITER_BREAKER);
        registry.circuitBreaker(REDIS_WECHAT_TOKEN_BREAKER);
        if (meterRegistry != null) {
            TaggedCircuitBreakerMetrics.ofCircuitBreakerRegistry(registry).bindTo(meterRegistry);
        }
        return registry;
    }

    static CircuitBreaker createRedisCircuitBreaker(String name, Clock clock) {
        return CircuitBreaker.of(name, defaultRedisCircuitBreakerConfig(clock));
    }

    static IllegalStateException circuitOpenException(CircuitBreaker breaker) {
        return new IllegalStateException(
                "Redis fail-open circuit breaker [" + breaker.getName() + "] is " + breaker.getState());
    }

    /**
     * 在已通过 {@link CircuitBreaker#tryAcquirePermission()} 获得许可后，仅包裹纯 Redis I/O 调用并完成单次熔断记账：
     * <ul>
     *   <li>仅将纯 Redis 调用纳入 {@code onSuccess}/{@code onError}，避免后置 L1/PubSub/解码异常触发双重记账；</li>
     *   <li>捕获 {@link Throwable}（含 Netty {@code OutOfDirectMemoryError} 等 {@link Error}）并配合 {@code finally}
     *       兜底归还许可，彻底杜绝 {@code HALF_OPEN} 唯一探针遇 {@code Error} 逃逸导致熔断器永久锁死；</li>
     *   <li>业务异常（{@link BusinessException} / {@link Cache.ValueRetrievalException}）仅归还许可而不计失败。</li>
     * </ul>
     */
    private static <T> T executePermittedRedisCall(CircuitBreaker breaker, Supplier<T> redisCall) {
        long start = System.nanoTime();
        boolean recorded = false;
        try {
            T result = redisCall.get();
            breaker.onSuccess(System.nanoTime() - start, TimeUnit.NANOSECONDS);
            recorded = true;
            return result;
        } catch (BusinessException | Cache.ValueRetrievalException ex) {
            breaker.releasePermission();
            recorded = true;
            throw ex;
        } catch (Throwable ex) {
            breaker.onError(System.nanoTime() - start, TimeUnit.NANOSECONDS, ex);
            recorded = true;
            throw ex;
        } finally {
            if (!recorded) {
                breaker.releasePermission();
            }
        }
    }

    private static void runPermittedRedisCall(CircuitBreaker breaker, Runnable redisCall) {
        executePermittedRedisCall(breaker, () -> {
            redisCall.run();
            return null;
        });
    }

    @Bean
    @ConditionalOnBean(RedissonClient.class)
    @ConditionalOnMissingBean(CacheManager.class)
    CacheManager redissonCacheManager(
            RedissonClient redissonClient, CircuitBreakerRegistry circuitBreakerRegistry) {
        return createRedissonCacheManager(
                redissonClient,
                this::recordDegraded,
                circuitBreakerRegistry.circuitBreaker(REDIS_CATALOG_CACHE_BREAKER));
    }

    public static RedissonSpringCacheManager createRedissonCacheManager(RedissonClient redissonClient) {
        return createRedissonCacheManager(
                redissonClient,
                (op, cache, ex) -> {
                },
                createRedisCircuitBreaker(REDIS_CATALOG_CACHE_BREAKER, Clock.systemUTC()));
    }

    static RedissonSpringCacheManager createRedissonCacheManager(
            RedissonClient redissonClient, DegradedObserver degradedObserver) {
        return createRedissonCacheManager(
                redissonClient,
                degradedObserver,
                createRedisCircuitBreaker(REDIS_CATALOG_CACHE_BREAKER, Clock.systemUTC()));
    }

    static RedissonSpringCacheManager createRedissonCacheManager(
            RedissonClient redissonClient,
            DegradedObserver degradedObserver,
            CircuitBreaker breaker) {
        Map<String, CacheConfig> configs = new LinkedHashMap<>();
        // CATEGORIES (<=32) 与 PORTAL_HOME (<=16) 键空间天然极小，使用纯 TTL 配置（maxSize=0）消除 L2 读命中 ZADD 写放大；
        // SHOP / CATALOG_DETAIL / CATALOG_LIST 保留有界 LRU，并由前方短 TTL Caffeine L1 吸收 99%+ 热点读流量。
        configs.put(MarketCacheNames.CATEGORIES, ttlOnlyCacheConfig(Duration.ofMinutes(10)));
        configs.put(MarketCacheNames.SHOP, boundedCacheConfig(Duration.ofMinutes(3), SHOP_MAX_SIZE));
        configs.put(MarketCacheNames.CATALOG_DETAIL,
                boundedCacheConfig(Duration.ofSeconds(30), CATALOG_DETAIL_MAX_SIZE));
        configs.put(MarketCacheNames.CATALOG_LIST, boundedCacheConfig(Duration.ofSeconds(30), CATALOG_LIST_MAX_SIZE));
        configs.put(MarketCacheNames.PORTAL_HOME, ttlOnlyCacheConfig(Duration.ofSeconds(30)));
        Map<String, com.github.benmanes.caffeine.cache.Cache<Object, Object>> l1Caches = createLocalL1Caches();
        var invalidationBus = new L1InvalidationBus(redissonClient, l1Caches);
        invalidationBus.attachCircuitRecoveryListener(breaker);
        var manager = new RedissonSpringCacheManager(redissonClient, configs) {
            private final ConcurrentHashMap<String, Cache> wrappedCaches = new ConcurrentHashMap<>();
            private final ConcurrentHashMap<String, Cache> localFallbackCaches = new ConcurrentHashMap<>();
            private final ConcurrentHashMap<String, Cache> noOpCaches = new ConcurrentHashMap<>();

            @Override
            public Cache getCache(String name) {
                if (name == null) {
                    return null;
                }
                Cache existing = wrappedCaches.get(name);
                if (existing != null) {
                    return existing;
                }
                if (!breaker.tryAcquirePermission()) {
                    degradedObserver.onDegraded("resolve", name, circuitOpenException(breaker));
                    return resolveFallbackCache(name);
                }
                final Cache delegate;
                try {
                    delegate = executePermittedRedisCall(breaker, () -> super.getCache(name));
                } catch (RuntimeException ex) {
                    degradedObserver.onDegraded("resolve", name, ex);
                    return resolveFallbackCache(name);
                }
                if (delegate == null) {
                    return null;
                }
                return wrappedCaches.computeIfAbsent(
                        name,
                        ignored -> new CircuitBreakingCache(
                                delegate, breaker, degradedObserver, l1Caches.get(name), invalidationBus));
            }

            private Cache resolveFallbackCache(String name) {
                var l1 = l1Caches.get(name);
                if (l1 != null) {
                    return localFallbackCaches.computeIfAbsent(
                            name, ignored -> new LocalOnlyFallbackCache(name, l1));
                }
                return noOpCaches.computeIfAbsent(name, NoOpCache::new);
            }
        };
        // 4 个公开目录查询方法均不返回 null（不存在抛 NOT_FOUND 异常），禁用空值缓存避免语义误导。
        manager.setAllowNullValues(false);
        return manager;
    }

    private static Map<String, com.github.benmanes.caffeine.cache.Cache<Object, Object>> createLocalL1Caches() {
        var caches = new LinkedHashMap<String, com.github.benmanes.caffeine.cache.Cache<Object, Object>>();
        caches.put(MarketCacheNames.CATEGORIES, buildL1Cache(CATEGORIES_L1_TTL, CATEGORIES_MAX_SIZE));
        caches.put(MarketCacheNames.SHOP, buildL1Cache(SHOP_L1_TTL, SHOP_MAX_SIZE));
        caches.put(MarketCacheNames.CATALOG_DETAIL, buildL1Cache(CATALOG_DETAIL_L1_TTL, CATALOG_DETAIL_MAX_SIZE));
        caches.put(MarketCacheNames.CATALOG_LIST, buildL1Cache(CATALOG_LIST_L1_TTL, CATALOG_LIST_MAX_SIZE));
        caches.put(MarketCacheNames.PORTAL_HOME, buildL1Cache(PORTAL_HOME_L1_TTL, PORTAL_HOME_MAX_SIZE));
        return Map.copyOf(caches);
    }

    private static com.github.benmanes.caffeine.cache.Cache<Object, Object> buildL1Cache(Duration ttl, int maxSize) {
        return Caffeine.newBuilder()
                .maximumSize(maxSize)
                .expireAfterWrite(ttl)
                .build();
    }

    @Bean
    @ConditionalOnBean(RedissonClient.class)
    @ConditionalOnMissingBean(WechatAccessTokenManager.TokenStore.class)
    WechatAccessTokenManager.TokenStore redissonWechatTokenStore(
            RedissonClient redissonClient,
            ObjectProvider<Clock> clockProvider,
            CircuitBreakerRegistry circuitBreakerRegistry) {
        return createRedissonWechatTokenStore(
                redissonClient,
                clockProvider.getIfAvailable(Clock::systemUTC),
                this::recordDegraded,
                circuitBreakerRegistry.circuitBreaker(REDIS_WECHAT_TOKEN_BREAKER));
    }

    public static WechatAccessTokenManager.TokenStore createRedissonWechatTokenStore(
            RedissonClient redissonClient, Clock clock) {
        return createRedissonWechatTokenStore(
                redissonClient,
                clock,
                (op, cache, ex) -> {
                },
                createRedisCircuitBreaker(REDIS_WECHAT_TOKEN_BREAKER, clock));
    }

    public static WechatAccessTokenManager.TokenStore createRedissonWechatTokenStore(
            RedissonClient redissonClient, Clock clock, DegradedObserver degradedObserver) {
        return createRedissonWechatTokenStore(
                redissonClient,
                clock,
                degradedObserver,
                createRedisCircuitBreaker(REDIS_WECHAT_TOKEN_BREAKER, clock));
    }

    static WechatAccessTokenManager.TokenStore createRedissonWechatTokenStore(
            RedissonClient redissonClient,
            Clock clock,
            DegradedObserver degradedObserver,
            CircuitBreaker breaker) {
        return new RedissonWechatTokenStore(redissonClient, clock, degradedObserver, breaker);
    }

    @Bean
    @ConditionalOnBean(RedissonClient.class)
    @ConditionalOnMissingBean(LruRateLimiter.RateLimitBackend.class)
    LruRateLimiter.RateLimitBackend redissonRateLimitBackend(
            RedissonClient redissonClient, CircuitBreakerRegistry circuitBreakerRegistry) {
        return createRedissonRateLimitBackend(
                redissonClient,
                this::recordDegraded,
                circuitBreakerRegistry.circuitBreaker(REDIS_RATE_LIMITER_BREAKER));
    }

    public static LruRateLimiter.RateLimitBackend createRedissonRateLimitBackend(RedissonClient redissonClient) {
        return createRedissonRateLimitBackend(
                redissonClient,
                (op, cache, ex) -> {
                },
                createRedisCircuitBreaker(REDIS_RATE_LIMITER_BREAKER, Clock.systemUTC()));
    }

    public static LruRateLimiter.RateLimitBackend createRedissonRateLimitBackend(
            RedissonClient redissonClient, DegradedObserver degradedObserver) {
        return createRedissonRateLimitBackend(
                redissonClient,
                degradedObserver,
                createRedisCircuitBreaker(REDIS_RATE_LIMITER_BREAKER, Clock.systemUTC()));
    }

    static LruRateLimiter.RateLimitBackend createRedissonRateLimitBackend(
            RedissonClient redissonClient,
            DegradedObserver degradedObserver,
            CircuitBreaker breaker) {
        return new RedissonRateLimitBackend(redissonClient, degradedObserver, breaker);
    }

    @FunctionalInterface
    public interface DegradedObserver {
        void onDegraded(String operation, String cacheName, RuntimeException ex);
    }

    /**
     * 基于 Redisson {@link RTopic}（{@link StringCodec}）的多节点 L1 异步失效总线：
     * <ul>
     *   <li>首次成功访问 Redis 后才以 {@code addListenerAsync} 惰性订阅，严格保持 {@code lazyInitialization=true}；</li>
     *   <li>任一节点执行 {@code evict}/{@code clear}/{@code put} 后异步广播轻量失效通知，兄弟节点毫秒级清理本地 L1；</li>
     *   <li>熔断器由开转闭恢复时主动清空全部本地 L1，消除分区期间可能残留的过期副本。</li>
     * </ul>
     */
    static final class L1InvalidationBus {
        private final RedissonClient redissonClient;
        private final Map<String, com.github.benmanes.caffeine.cache.Cache<Object, Object>> l1Caches;
        private final String instanceId = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        private final AtomicBoolean subscribeAttempted = new AtomicBoolean(false);
        private final AtomicBoolean recoveryListenerAttached = new AtomicBoolean(false);
        private final AtomicBoolean pendingRecoveryClear = new AtomicBoolean(false);

        L1InvalidationBus(
                RedissonClient redissonClient,
                Map<String, com.github.benmanes.caffeine.cache.Cache<Object, Object>> l1Caches) {
            this.redissonClient = Objects.requireNonNull(redissonClient, "redissonClient");
            this.l1Caches = Objects.requireNonNull(l1Caches, "l1Caches");
        }

        void attachCircuitRecoveryListener(CircuitBreaker breaker) {
            if (breaker == null || !recoveryListenerAttached.compareAndSet(false, true)) {
                return;
            }
            breaker.getEventPublisher().onStateTransition(event -> {
                CircuitBreaker.State from = event.getStateTransition().getFromState();
                CircuitBreaker.State to = event.getStateTransition().getToState();
                if (to == CircuitBreaker.State.CLOSED
                        && (from == CircuitBreaker.State.HALF_OPEN
                                || from == CircuitBreaker.State.OPEN
                                || from == CircuitBreaker.State.FORCED_OPEN)) {
                    pendingRecoveryClear.set(true);
                }
            });
        }

        boolean flushLocalIfRecovered() {
            if (pendingRecoveryClear.compareAndSet(true, false)) {
                clearAllLocal();
                return true;
            }
            return false;
        }

        void ensureSubscribed() {
            if (!subscribeAttempted.compareAndSet(false, true)) {
                return;
            }
            try {
                RTopic topic = redissonClient.getTopic(L1_INVALIDATION_TOPIC, StringCodec.INSTANCE);
                if (topic == null) {
                    return;
                }
                topic.addListenerAsync(String.class, (channel, msg) -> handleMessage(msg))
                        .whenComplete((listenerId, err) -> {
                            if (err != null) {
                                subscribeAttempted.set(false);
                            }
                        });
            } catch (RuntimeException ignored) {
                subscribeAttempted.set(false);
            }
        }

        void publishEvict(String cacheName, Object key) {
            if (cacheName == null) {
                return;
            }
            if (key instanceof String keyStr && keyStr.indexOf('\n') < 0) {
                publishAsync(instanceId + "\nE\n" + cacheName + "\n" + keyStr);
            } else {
                publishClear(cacheName);
            }
        }

        void publishClear(String cacheName) {
            if (cacheName == null) {
                return;
            }
            publishAsync(instanceId + "\nC\n" + cacheName);
        }

        void clearAllLocal() {
            for (var cache : l1Caches.values()) {
                cache.invalidateAll();
            }
        }

        private void publishAsync(String payload) {
            try {
                RTopic topic = redissonClient.getTopic(L1_INVALIDATION_TOPIC, StringCodec.INSTANCE);
                if (topic != null) {
                    topic.publishAsync(payload);
                }
            } catch (RuntimeException ignored) {
                // Fail-open: short L1 TTL (5-30s) bounds cross-node staleness even if pub/sub drops.
            }
        }

        void handleMessage(String message) {
            if (message == null || message.isEmpty()) {
                return;
            }
            int first = message.indexOf('\n');
            if (first <= 0) {
                return;
            }
            String sender = message.substring(0, first);
            if (instanceId.equals(sender)) {
                return;
            }
            int second = message.indexOf('\n', first + 1);
            if (second <= first + 1) {
                return;
            }
            String op = message.substring(first + 1, second);
            if ("C".equals(op)) {
                String cacheName = message.substring(second + 1);
                var l1 = l1Caches.get(cacheName);
                if (l1 != null) {
                    l1.invalidateAll();
                }
                return;
            }
            if ("E".equals(op)) {
                int third = message.indexOf('\n', second + 1);
                if (third <= second + 1) {
                    return;
                }
                String cacheName = message.substring(second + 1, third);
                String key = message.substring(third + 1);
                var l1 = l1Caches.get(cacheName);
                if (l1 != null) {
                    l1.invalidate(key);
                }
            }
        }
    }

    /**
     * Redis 熔断开启或冷启动解析失败期间的已知目录缓存本地 Caffeine L1 降级视图：
     * 保留本地 L1 读/写/失效与 {@code get(key, Callable)} Singleflight 防击穿能力，避免流量完全穿透至数据库。
     */
    static final class LocalOnlyFallbackCache implements Cache {
        private final String name;
        private final com.github.benmanes.caffeine.cache.Cache<Object, Object> localL1;

        LocalOnlyFallbackCache(
                String name, com.github.benmanes.caffeine.cache.Cache<Object, Object> localL1) {
            this.name = Objects.requireNonNull(name, "name");
            this.localL1 = Objects.requireNonNull(localL1, "localL1");
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public Object getNativeCache() {
            return localL1;
        }

        @Override
        public ValueWrapper get(Object key) {
            Object hit = localL1.getIfPresent(key);
            return hit != null ? new SimpleValueWrapper(hit) : null;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> T get(Object key, Class<T> type) {
            Object hit = localL1.getIfPresent(key);
            if (hit == null) {
                return null;
            }
            if (type != null && !type.isInstance(hit)) {
                throw new IllegalStateException(
                        "Cached value is not of required type [" + type.getName() + "]: " + hit);
            }
            return (T) hit;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> T get(Object key, Callable<T> valueLoader) {
            Object hit = localL1.getIfPresent(key);
            if (hit != null) {
                return (T) hit;
            }
            return (T) localL1.get(key, k -> {
                try {
                    return valueLoader.call();
                } catch (Exception ex) {
                    throw new ValueRetrievalException(k, valueLoader, ex);
                }
            });
        }

        @Override
        public void put(Object key, Object value) {
            if (value != null) {
                localL1.put(key, value);
            } else {
                localL1.invalidate(key);
            }
        }

        @Override
        public ValueWrapper putIfAbsent(Object key, Object value) {
            if (value == null) {
                Object existing = localL1.getIfPresent(key);
                return existing != null ? new SimpleValueWrapper(existing) : null;
            }
            Object existing = localL1.asMap().putIfAbsent(key, value);
            return existing != null ? new SimpleValueWrapper(existing) : null;
        }

        @Override
        public void evict(Object key) {
            localL1.invalidate(key);
        }

        @Override
        public void clear() {
            localL1.invalidateAll();
        }
    }

    static final class CircuitBreakingCache implements Cache {
        private final Cache delegate;
        private final CircuitBreaker breaker;
        private final DegradedObserver degradedObserver;
        private final com.github.benmanes.caffeine.cache.Cache<Object, Object> localL1;
        private final L1InvalidationBus invalidationBus;

        CircuitBreakingCache(
                Cache delegate, CircuitBreaker breaker, DegradedObserver degradedObserver) {
            this(delegate, breaker, degradedObserver, null, null);
        }

        CircuitBreakingCache(
                Cache delegate,
                CircuitBreaker breaker,
                DegradedObserver degradedObserver,
                com.github.benmanes.caffeine.cache.Cache<Object, Object> localL1,
                L1InvalidationBus invalidationBus) {
            this.delegate = Objects.requireNonNull(delegate, "delegate");
            this.breaker = Objects.requireNonNull(breaker, "breaker");
            this.degradedObserver = Objects.requireNonNull(degradedObserver, "degradedObserver");
            this.localL1 = localL1;
            this.invalidationBus = invalidationBus;
            if (invalidationBus != null) {
                invalidationBus.attachCircuitRecoveryListener(breaker);
            }
        }

        @Override
        public String getName() {
            return delegate.getName();
        }

        @Override
        public Object getNativeCache() {
            return delegate.getNativeCache();
        }

        @Override
        public ValueWrapper get(Object key) {
            flushLocalOnCircuitRecovery();
            if (localL1 != null) {
                Object hit = localL1.getIfPresent(key);
                if (hit != null) {
                    return new SimpleValueWrapper(hit);
                }
            }
            if (!breaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("get", getName(), circuitOpenException(breaker));
                return null;
            }
            ValueWrapper value = executePermittedRedisCall(breaker, () -> delegate.get(key));
            afterRedisSuccess(true);
            if (localL1 != null && value != null && value.get() != null) {
                localL1.put(key, value.get());
            }
            return value;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> T get(Object key, Class<T> type) {
            flushLocalOnCircuitRecovery();
            if (localL1 != null) {
                Object hit = localL1.getIfPresent(key);
                if (hit != null) {
                    if (type != null && !type.isInstance(hit)) {
                        throw new IllegalStateException(
                                "Cached value is not of required type [" + type.getName() + "]: " + hit);
                    }
                    return (T) hit;
                }
            }
            if (!breaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("get", getName(), circuitOpenException(breaker));
                return null;
            }
            T value = executePermittedRedisCall(breaker, () -> delegate.get(key, type));
            afterRedisSuccess(true);
            if (localL1 != null && value != null) {
                localL1.put(key, value);
            }
            return value;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> T get(Object key, Callable<T> valueLoader) {
            flushLocalOnCircuitRecovery();
            if (localL1 != null) {
                Object hit = localL1.getIfPresent(key);
                if (hit != null) {
                    return (T) hit;
                }
                T loaded = null;
                try {
                    loaded = (T) localL1.get(key, k -> loadWithL2Fallback(k, valueLoader));
                    return loaded;
                } finally {
                    if (flushLocalOnCircuitRecovery() && loaded != null) {
                        localL1.put(key, loaded);
                    }
                }
            }
            if (!breaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("get", getName(), circuitOpenException(breaker));
                try {
                    return valueLoader.call();
                } catch (Exception ex) {
                    throw new ValueRetrievalException(key, valueLoader, ex);
                }
            }
            T value = executePermittedRedisCall(breaker, () -> delegate.get(key, valueLoader));
            afterRedisSuccess(true);
            return value;
        }

        @Override
        public void put(Object key, Object value) {
            if (localL1 != null) {
                if (value != null) {
                    localL1.put(key, value);
                } else {
                    localL1.invalidate(key);
                }
            }
            if (!breaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("put", getName(), circuitOpenException(breaker));
                return;
            }
            runPermittedRedisCall(breaker, () -> delegate.put(key, value));
            if (afterRedisSuccess(true) && localL1 != null && value != null) {
                localL1.put(key, value);
            }
            if (invalidationBus != null) {
                invalidationBus.publishEvict(getName(), key);
            }
        }

        @Override
        public ValueWrapper putIfAbsent(Object key, Object value) {
            flushLocalOnCircuitRecovery();
            if (!breaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("putIfAbsent", getName(), circuitOpenException(breaker));
                return putIfAbsentLocalFallback(key, value);
            }
            final ValueWrapper existing;
            try {
                existing = executePermittedRedisCall(breaker, () -> delegate.putIfAbsent(key, value));
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("putIfAbsent", getName(), ex);
                return putIfAbsentLocalFallback(key, value);
            }
            afterRedisSuccess(true);
            if (existing != null) {
                if (localL1 != null && existing.get() != null) {
                    localL1.put(key, existing.get());
                }
                return existing;
            }
            if (localL1 != null && value != null) {
                localL1.put(key, value);
            }
            if (invalidationBus != null) {
                invalidationBus.publishEvict(getName(), key);
            }
            return null;
        }

        @Override
        public void evict(Object key) {
            if (localL1 != null) {
                localL1.invalidate(key);
            }
            if (!breaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("evict", getName(), circuitOpenException(breaker));
                return;
            }
            runPermittedRedisCall(breaker, () -> delegate.evict(key));
            afterRedisSuccess(true);
            if (invalidationBus != null) {
                invalidationBus.publishEvict(getName(), key);
            }
        }

        @Override
        public void clear() {
            if (localL1 != null) {
                localL1.invalidateAll();
            }
            if (!breaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("clear", getName(), circuitOpenException(breaker));
                return;
            }
            runPermittedRedisCall(breaker, delegate::clear);
            afterRedisSuccess(true);
            if (invalidationBus != null) {
                invalidationBus.publishClear(getName());
            }
        }

        private ValueWrapper putIfAbsentLocalFallback(Object key, Object value) {
            if (localL1 == null) {
                return null;
            }
            if (value == null) {
                Object existing = localL1.getIfPresent(key);
                return existing != null ? new SimpleValueWrapper(existing) : null;
            }
            Object existing = localL1.asMap().putIfAbsent(key, value);
            return existing != null ? new SimpleValueWrapper(existing) : null;
        }

        private <T> Object loadWithL2Fallback(Object key, Callable<T> valueLoader) {
            if (breaker.tryAcquirePermission()) {
                ValueWrapper l2Hit = null;
                boolean l2Succeeded = false;
                try {
                    l2Hit = executePermittedRedisCall(breaker, () -> delegate.get(key));
                    l2Succeeded = true;
                } catch (RuntimeException ex) {
                    degradedObserver.onDegraded("get", getName(), ex);
                }
                if (l2Succeeded) {
                    afterRedisSuccess(false);
                    if (l2Hit != null && l2Hit.get() != null) {
                        return l2Hit.get();
                    }
                }
            } else {
                degradedObserver.onDegraded("get", getName(), circuitOpenException(breaker));
            }
            final T loaded;
            try {
                loaded = valueLoader.call();
            } catch (Exception ex) {
                throw new ValueRetrievalException(key, valueLoader, ex);
            }
            if (loaded != null && breaker.tryAcquirePermission()) {
                boolean l2PutSucceeded = false;
                try {
                    runPermittedRedisCall(breaker, () -> delegate.put(key, loaded));
                    l2PutSucceeded = true;
                } catch (RuntimeException ex) {
                    degradedObserver.onDegraded("put", getName(), ex);
                }
                if (l2PutSucceeded) {
                    afterRedisSuccess(false);
                }
            }
            return loaded;
        }

        private boolean flushLocalOnCircuitRecovery() {
            return invalidationBus != null && invalidationBus.flushLocalIfRecovered();
        }

        private boolean afterRedisSuccess(boolean flushNow) {
            if (invalidationBus != null) {
                invalidationBus.ensureSubscribed();
                if (flushNow) {
                    return invalidationBus.flushLocalIfRecovered();
                }
            }
            return false;
        }
    }

    /**
     * 基于 Redisson Lua {@link RScript}（{@link StringCodec}）的分布式限流与防爆破后端。
     * 所有业务键均先经过 SHA-256 哈希再拼接 Redis 键名，避免在 Redis 或降级日志中落入任何 IP/账号明文；
     * 发生 Redis 异常时上报 {@code market.cache.degraded} 并抛出异常交由 {@link LruRateLimiter} Fail-Open 回退至本地桶。
     */
    static final class RedissonRateLimitBackend implements LruRateLimiter.RateLimitBackend {
        private static final long MINUTE_WINDOW_TTL_MS = 120_000L;
        private static final long SLIDING_TTL_PADDING_MS = 5_000L;

        private static final String MINUTE_WINDOW_SCRIPT = """
                local current = redis.call('INCR', KEYS[1])
                if current == 1 then
                    redis.call('PEXPIRE', KEYS[1], ARGV[1])
                end
                return current
                """;

        private static final String SLIDING_RESERVE_SCRIPT = """
                local cutoff = tonumber(ARGV[1])
                local now = tonumber(ARGV[2])
                local maxFailures = tonumber(ARGV[3])
                local member = ARGV[4]
                local ttlMs = tonumber(ARGV[5])
                redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff)
                if redis.call('ZCARD', KEYS[1]) >= maxFailures then
                    return 0
                end
                redis.call('ZADD', KEYS[1], now, member)
                redis.call('PEXPIRE', KEYS[1], ttlMs)
                return 1
                """;

        private static final String SLIDING_RELEASE_SCRIPT = """
                return redis.call('ZREM', KEYS[1], ARGV[1])
                """;

        private static final String MINUTE_WINDOW_SHA1 = sha1Hex(MINUTE_WINDOW_SCRIPT);
        private static final String SLIDING_RESERVE_SHA1 = sha1Hex(SLIDING_RESERVE_SCRIPT);
        private static final String SLIDING_RELEASE_SHA1 = sha1Hex(SLIDING_RELEASE_SCRIPT);

        private final RedissonClient redissonClient;
        private final DegradedObserver degradedObserver;
        private final CircuitBreaker circuitBreaker;

        RedissonRateLimitBackend(
                RedissonClient redissonClient,
                DegradedObserver degradedObserver,
                CircuitBreaker circuitBreaker) {
            this.redissonClient = Objects.requireNonNull(redissonClient, "redissonClient");
            this.degradedObserver = Objects.requireNonNull(degradedObserver, "degradedObserver");
            this.circuitBreaker = Objects.requireNonNull(circuitBreaker, "circuitBreaker");
        }

        @Override
        public boolean tryAcquireMinuteWindow(
                String bucketNamespace, String boundedKey, long epochMinute, int maxPerMinute) {
            if (maxPerMinute <= 0) {
                return false;
            }
            if (!circuitBreaker.tryAcquirePermission()) {
                RuntimeException openEx = circuitOpenException(circuitBreaker);
                degradedObserver.onDegraded("acquire", RATE_LIMIT_CACHE_NAME, openEx);
                throw openEx;
            }
            String key = "rl:m:" + bucketNamespace + ":" + epochMinute + ":" + sha256Hex(boundedKey);
            final Long count;
            try {
                count = executePermittedRedisCall(circuitBreaker, () -> {
                    Long value = evalWithShaFallback(
                            redissonClient.getScript(StringCodec.INSTANCE),
                            MINUTE_WINDOW_SHA1,
                            MINUTE_WINDOW_SCRIPT,
                            List.<Object>of(key),
                            Long.toString(MINUTE_WINDOW_TTL_MS));
                    if (value == null) {
                        throw new IllegalStateException("Redis minute-window script returned null");
                    }
                    return value;
                });
            } catch (BusinessException ex) {
                throw ex;
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("acquire", RATE_LIMIT_CACHE_NAME, ex);
                throw ex;
            }
            return count <= maxPerMinute;
        }

        @Override
        public LruRateLimiter.SlidingFailureBucket.Permit tryReserveFailureSlot(
                String bucketNamespace, String boundedKey, long nowMs, long windowMs, int maxFailures) {
            if (maxFailures <= 0) {
                throw new BusinessException(CommonErrorCode.RATE_LIMITED);
            }
            if (!circuitBreaker.tryAcquirePermission()) {
                RuntimeException openEx = circuitOpenException(circuitBreaker);
                degradedObserver.onDegraded("reserve", RATE_LIMIT_CACHE_NAME, openEx);
                throw openEx;
            }
            String key = "rl:f:" + bucketNamespace + ":" + sha256Hex(boundedKey);
            long cutoffMs = nowMs - windowMs;
            long ttlMs = windowMs + SLIDING_TTL_PADDING_MS;
            String slotToken = nowMs + ":" + UUID.randomUUID();
            final Long reserved;
            try {
                reserved = executePermittedRedisCall(circuitBreaker, () -> {
                    Long value = evalWithShaFallback(
                            redissonClient.getScript(StringCodec.INSTANCE),
                            SLIDING_RESERVE_SHA1,
                            SLIDING_RESERVE_SCRIPT,
                            List.<Object>of(key),
                            Long.toString(cutoffMs),
                            Long.toString(nowMs),
                            Integer.toString(maxFailures),
                            slotToken,
                            Long.toString(ttlMs));
                    if (value == null) {
                        throw new IllegalStateException("Redis sliding-window reserve script returned null");
                    }
                    return value;
                });
            } catch (BusinessException ex) {
                throw ex;
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("reserve", RATE_LIMIT_CACHE_NAME, ex);
                throw ex;
            }
            if (reserved == 0L) {
                throw new BusinessException(CommonErrorCode.RATE_LIMITED);
            }
            return () -> releaseSlotQuietly(key, slotToken);
        }

        private void releaseSlotQuietly(String key, String slotToken) {
            if (!circuitBreaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("release", RATE_LIMIT_CACHE_NAME, circuitOpenException(circuitBreaker));
                return;
            }
            try {
                runPermittedRedisCall(
                        circuitBreaker,
                        () -> evalWithShaFallback(
                                redissonClient.getScript(StringCodec.INSTANCE),
                                SLIDING_RELEASE_SHA1,
                                SLIDING_RELEASE_SCRIPT,
                                List.<Object>of(key),
                                slotToken));
            } catch (BusinessException ignored) {
                // BusinessException is never a Redis outage.
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("release", RATE_LIMIT_CACHE_NAME, ex);
            }
        }

        private static Long evalWithShaFallback(
                RScript script, String sha1, String lua, List<Object> keys, Object... values) {
            try {
                return script.evalSha(RScript.Mode.READ_WRITE, sha1, RScript.ReturnType.INTEGER, keys, values);
            } catch (RuntimeException ex) {
                if (isNoScriptError(ex)) {
                    return script.eval(RScript.Mode.READ_WRITE, lua, RScript.ReturnType.INTEGER, keys, values);
                }
                throw ex;
            }
        }

        private static boolean isNoScriptError(Throwable ex) {
            Throwable cursor = ex;
            int depth = 0;
            while (cursor != null && depth < 6) {
                String msg = cursor.getMessage();
                if (msg != null && msg.toUpperCase(Locale.ROOT).contains("NOSCRIPT")) {
                    return true;
                }
                cursor = cursor.getCause();
                depth++;
            }
            return false;
        }

        private static String sha1Hex(String script) {
            try {
                byte[] digest = MessageDigest.getInstance("SHA-1")
                        .digest(script.getBytes(StandardCharsets.UTF_8));
                return HexFormat.of().formatHex(digest);
            } catch (NoSuchAlgorithmException ex) {
                throw new IllegalStateException("SHA-1 unavailable", ex);
            }
        }

        private static String sha256Hex(String value) {
            return Crypto.sha256(value == null ? "unknown" : value);
        }
    }

    /**
     * 基于 Redisson {@link RBucket}（{@link StringCodec}）的微信 {@code access_token} 分布式共享缓存。
     * <ul>
     *   <li>增加 15 秒有界本地读缓存（严格不超过 token 实际 {@code expiresAt}），写入/清理同步更新/失效；</li>
     *   <li>任何 Redis 异常均触发 Fail-Open 降级至进程内快照并启动短冷却熔断，绝不记录明文 token 或键名。</li>
     * </ul>
     */
    static final class RedissonWechatTokenStore implements WechatAccessTokenManager.TokenStore {
        static final Duration LOCAL_READ_CACHE_TTL = Duration.ofSeconds(15);

        private record LocalReadEntry(WechatAccessTokenManager.CachedToken token, Instant refreshAfter) {}

        private final RedissonClient redissonClient;
        private final Clock clock;
        private final DegradedObserver degradedObserver;
        private final CircuitBreaker circuitBreaker;
        private final ConcurrentHashMap<String, LocalReadEntry> localReadCache = new ConcurrentHashMap<>();
        private final ConcurrentHashMap<String, WechatAccessTokenManager.CachedToken> localFallback = new ConcurrentHashMap<>();

        RedissonWechatTokenStore(
                RedissonClient redissonClient,
                Clock clock,
                DegradedObserver degradedObserver,
                CircuitBreaker circuitBreaker) {
            this.redissonClient = Objects.requireNonNull(redissonClient, "redissonClient");
            this.clock = Objects.requireNonNull(clock, "clock");
            this.degradedObserver = Objects.requireNonNull(degradedObserver, "degradedObserver");
            this.circuitBreaker = Objects.requireNonNull(circuitBreaker, "circuitBreaker");
        }

        @Override
        public Optional<WechatAccessTokenManager.CachedToken> get(String cacheKey) {
            if (cacheKey == null || cacheKey.isBlank()) {
                return Optional.empty();
            }
            Instant now = clock.instant();
            LocalReadEntry hot = localReadCache.get(cacheKey);
            if (hot != null) {
                if (now.isBefore(hot.refreshAfter()) && now.isBefore(hot.token().expiresAt())) {
                    return Optional.of(hot.token());
                }
                localReadCache.remove(cacheKey, hot);
            }
            return readFromRedis(cacheKey, now);
        }

        @Override
        public Optional<WechatAccessTokenManager.CachedToken> getFresh(String cacheKey) {
            if (cacheKey == null || cacheKey.isBlank()) {
                return Optional.empty();
            }
            return readFromRedis(cacheKey, clock.instant());
        }

        private Optional<WechatAccessTokenManager.CachedToken> readFromRedis(String cacheKey, Instant now) {
            if (!circuitBreaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("get", WECHAT_TOKEN_CACHE_NAME, circuitOpenException(circuitBreaker));
                return readLocalFallback(cacheKey);
            }
            final RBucket<String> bucket;
            final String raw;
            try {
                @SuppressWarnings("unchecked")
                RBucket<String>[] bucketRef = new RBucket[1];
                raw = executePermittedRedisCall(circuitBreaker, () -> {
                    RBucket<String> resolved = redissonClient.getBucket(cacheKey, StringCodec.INSTANCE);
                    bucketRef[0] = resolved;
                    return resolved.get();
                });
                bucket = bucketRef[0];
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("get", WECHAT_TOKEN_CACHE_NAME, ex);
                return readLocalFallback(cacheKey);
            }
            if (raw == null) {
                localReadCache.remove(cacheKey);
                localFallback.remove(cacheKey);
                return Optional.empty();
            }
            Optional<WechatAccessTokenManager.CachedToken> decoded = decodeToken(raw);
            if (decoded.isEmpty() || !now.isBefore(decoded.get().expiresAt())) {
                localReadCache.remove(cacheKey);
                localFallback.remove(cacheKey);
                evictQuietly(bucket);
                return Optional.empty();
            }
            WechatAccessTokenManager.CachedToken token = decoded.get();
            cacheLocally(cacheKey, token, now);
            return Optional.of(token);
        }

        @Override
        public void put(String cacheKey, WechatAccessTokenManager.CachedToken token) {
            if (cacheKey == null || cacheKey.isBlank() || token == null) {
                return;
            }
            Instant now = clock.instant();
            Duration ttl = Duration.between(now, token.expiresAt());
            if (ttl.isZero() || ttl.isNegative()) {
                localReadCache.remove(cacheKey);
                localFallback.remove(cacheKey);
                evict(cacheKey);
                return;
            }
            cacheLocally(cacheKey, token, now);
            if (!circuitBreaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("put", WECHAT_TOKEN_CACHE_NAME, circuitOpenException(circuitBreaker));
                return;
            }
            String payload = token.expiresAt().toEpochMilli() + "\n" + token.accessToken();
            try {
                runPermittedRedisCall(
                        circuitBreaker,
                        () -> redissonClient.getBucket(cacheKey, StringCodec.INSTANCE).set(payload, ttl));
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("put", WECHAT_TOKEN_CACHE_NAME, ex);
            }
        }

        @Override
        public void evict(String cacheKey) {
            if (cacheKey == null || cacheKey.isBlank()) {
                return;
            }
            localReadCache.remove(cacheKey);
            localFallback.remove(cacheKey);
            if (!circuitBreaker.tryAcquirePermission()) {
                degradedObserver.onDegraded("evict", WECHAT_TOKEN_CACHE_NAME, circuitOpenException(circuitBreaker));
                return;
            }
            try {
                runPermittedRedisCall(
                        circuitBreaker,
                        () -> redissonClient.getBucket(cacheKey, StringCodec.INSTANCE).delete());
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("evict", WECHAT_TOKEN_CACHE_NAME, ex);
            }
        }

        private void cacheLocally(String cacheKey, WechatAccessTokenManager.CachedToken token, Instant now) {
            localFallback.put(cacheKey, token);
            Instant candidateRefresh = now.plus(LOCAL_READ_CACHE_TTL);
            Instant refreshAfter = candidateRefresh.isBefore(token.expiresAt()) ? candidateRefresh : token.expiresAt();
            localReadCache.put(cacheKey, new LocalReadEntry(token, refreshAfter));
        }

        private Optional<WechatAccessTokenManager.CachedToken> readLocalFallback(String cacheKey) {
            WechatAccessTokenManager.CachedToken fallback = localFallback.get(cacheKey);
            if (fallback == null) {
                return Optional.empty();
            }
            if (!clock.instant().isBefore(fallback.expiresAt())) {
                localFallback.remove(cacheKey, fallback);
                return Optional.empty();
            }
            return Optional.of(fallback);
        }

        private void evictQuietly(RBucket<String> bucket) {
            try {
                bucket.delete();
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("evict", WECHAT_TOKEN_CACHE_NAME, ex);
            }
        }

        private static Optional<WechatAccessTokenManager.CachedToken> decodeToken(String raw) {
            int sep = raw.indexOf('\n');
            if (sep <= 0 || sep + 1 >= raw.length()) {
                return Optional.empty();
            }
            final long expiresAtEpochMilli;
            try {
                expiresAtEpochMilli = Long.parseLong(raw.substring(0, sep));
            } catch (NumberFormatException ex) {
                return Optional.empty();
            }
            String accessToken = raw.substring(sep + 1);
            if (accessToken.isBlank() || accessToken.indexOf('\n') >= 0 || accessToken.indexOf('\r') >= 0) {
                return Optional.empty();
            }
            return Optional.of(new WechatAccessTokenManager.CachedToken(
                    accessToken, Instant.ofEpochMilli(expiresAtEpochMilli)));
        }
    }

    private void recordDegraded(String operation, String cacheName, RuntimeException ex) {
        String safeCache = cacheName == null ? "unknown" : cacheName;
        MeterRegistry registry = meterRegistryProvider.getIfAvailable();
        if (registry != null) {
            registry.counter("market.cache.degraded", "operation", operation, "cache", safeCache).increment();
        }
        long now = System.nanoTime();
        AtomicLong lastLogged = lastWarnLogNanosByKey.computeIfAbsent(
                operation + ":" + safeCache, ignored -> new AtomicLong(0L));
        long prev = lastLogged.get();
        if ((prev == 0L || now - prev >= WARN_LOG_THROTTLE_NANOS)
                && lastLogged.compareAndSet(prev, now)) {
            DiagnosticLogPort log = logProvider.getIfAvailable(() -> DiagnosticLogPort.NOOP);
            log.warn("cache.redisson.degraded", Map.of("operation", operation, "cache", safeCache), ex);
        }
    }

    private static CacheConfig boundedCacheConfig(Duration ttl, int maxSize) {
        var config = new CacheConfig(ttl.toMillis(), 0);
        config.setMaxSize(maxSize);
        config.setEvictionMode(EvictionMode.LRU);
        return config;
    }

    private static CacheConfig ttlOnlyCacheConfig(Duration ttl) {
        return new CacheConfig(ttl.toMillis(), 0);
    }

    @Override
    public CacheErrorHandler errorHandler() {
        return new CacheErrorHandler() {
            @Override
            public void handleCacheGetError(RuntimeException exception, Cache cache, Object key) {
                warn("get", cache, exception);
            }

            @Override
            public void handleCachePutError(RuntimeException exception, Cache cache, Object key, Object value) {
                warn("put", cache, exception);
            }

            @Override
            public void handleCacheEvictError(RuntimeException exception, Cache cache, Object key) {
                warn("evict", cache, exception);
            }

            @Override
            public void handleCacheClearError(RuntimeException exception, Cache cache) {
                warn("clear", cache, exception);
            }

            private void warn(String operation, Cache cache, RuntimeException ex) {
                recordDegraded(operation, cache == null ? "unknown" : cache.getName(), ex);
            }
        };
    }

    private static String normalizePrefix(String rawPrefix) {
        String candidate = trimToNull(rawPrefix);
        if (candidate == null) {
            candidate = "yifulu:cache:";
        }
        if (!SAFE_PREFIX_PATTERN.matcher(candidate).matches()) {
            throw new IllegalArgumentException("REDIS_KEY_PREFIX must match [A-Za-z0-9._:-]{1,64}");
        }
        return candidate.endsWith(":") ? candidate : candidate + ":";
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.strip();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private record PrefixNameMapper(String prefix) implements NameMapper {
        @Override
        public String map(String name) {
            if (name == null || name.startsWith(prefix)) {
                return name;
            }
            return prefix + name;
        }

        @Override
        public String unmap(String name) {
            if (name != null && name.startsWith(prefix)) {
                return name.substring(prefix.length());
            }
            return name;
        }
    }

    /**
     * 仅对受控白名单域类型与 Java 17 Record/密封视图写入 {@code @class} 类型元数据，
     * 对 JDK 不可变集合（{@code List.of}/{@code Set.of}/{@code Map.of}）不写内部私有名，避免反序列化失败。
     */
    private static final class StrictDomainJsonJacksonCodec extends JsonJacksonCodec {
        private static final PolymorphicTypeValidator ALLOWED_TYPES = BasicPolymorphicTypeValidator.builder()
                .allowIfSubType("com.yifulu.market.")
                .allowIfSubType("java.util.ArrayList")
                .allowIfSubType("java.util.LinkedHashSet")
                .allowIfSubType("java.util.HashSet")
                .allowIfSubType("java.util.LinkedHashMap")
                .allowIfSubType("java.util.HashMap")
                .allowIfSubType("java.util.TreeMap")
                .allowIfSubType("java.time.")
                .build();

        StrictDomainJsonJacksonCodec(ObjectMapper mapper) {
            super(mapper, false);
        }

        @Override
        public org.redisson.client.protocol.Encoder getValueEncoder() {
            var delegate = super.getValueEncoder();
            return in -> {
                if (in instanceof java.util.List<?> list && !(in instanceof java.util.ArrayList<?>)) {
                    return delegate.encode(new java.util.ArrayList<>(list));
                }
                return delegate.encode(in);
            };
        }

        @Override
        protected void initTypeInclusion(ObjectMapper mapObjectMapper) {
            var typer = new ObjectMapper.DefaultTypeResolverBuilder(
                    ObjectMapper.DefaultTyping.NON_FINAL, ALLOWED_TYPES) {
                @Override
                public boolean useForType(JavaType t) {
                    if (t.isPrimitive() || t.isEnumType() || t.isTypeOrSubTypeOf(String.class)
                            || t.isTypeOrSubTypeOf(Number.class) || t.isTypeOrSubTypeOf(Boolean.class)
                            || t.isTypeOrSubTypeOf(java.time.temporal.Temporal.class)) {
                        return false;
                    }
                    Class<?> raw = t.getRawClass();
                    if (raw == Object.class || raw == java.util.ArrayList.class) {
                        return true;
                    }
                    if (t.isCollectionLikeType() || t.isMapLikeType()
                            || t.isTypeOrSubTypeOf(Collection.class) || t.isTypeOrSubTypeOf(Map.class)) {
                        return false;
                    }
                    return raw.getName().startsWith("com.yifulu.market.");
                }
            };
            typer.init(JsonTypeInfo.Id.CLASS, null);
            typer.inclusion(JsonTypeInfo.As.PROPERTY);
            mapObjectMapper.setDefaultTyping(typer);
        }
    }
}
