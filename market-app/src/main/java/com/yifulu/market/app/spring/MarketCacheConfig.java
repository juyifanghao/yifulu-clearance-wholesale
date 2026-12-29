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
import com.yifulu.market.cases.catalog.MarketCacheNames;
import com.yifulu.market.domain.shared.adapter.port.DiagnosticLogPort;
import com.yifulu.market.infrastructure.adapter.port.wechat.WechatAccessTokenManager;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import org.redisson.Redisson;
import org.redisson.api.EvictionMode;
import org.redisson.api.NameMapper;
import org.redisson.api.RBucket;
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
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;

/**
 * 标准 Spring Cache + Redisson 装配配置。
 *
 * <ul>
 *   <li>默认 {@code REDIS_ENABLED=false} 时回退至 Spring 内置 {@code CompositeCacheManager(fallbackToNoOpCache=true)}，
 *       单测与无 Redis 环境零外部连接；</li>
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
    public static final String WECHAT_TOKEN_CACHE_NAME = "wechatAccessToken";

    private static final int REDISSON_THREADS = 4;
    private static final int REDISSON_NETTY_THREADS = 4;
    private static final int REDISSON_SUB_POOL_SIZE = 4;
    private static final Pattern SAFE_PREFIX_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{1,64}$");

    private final ObjectProvider<DiagnosticLogPort> logProvider;
    private final ObjectProvider<MeterRegistry> meterRegistryProvider;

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
        SingleServerConfig single = config.useSingleServer()
                .setAddress(scheme + host + ":" + port)
                .setDatabase(database)
                .setTimeout(timeoutMs)
                .setConnectTimeout(timeoutMs)
                .setRetryAttempts(1)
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
    @ConditionalOnBean(RedissonClient.class)
    @ConditionalOnMissingBean(CacheManager.class)
    CacheManager redissonCacheManager(RedissonClient redissonClient) {
        return createRedissonCacheManager(redissonClient, this::recordDegraded);
    }

    public static RedissonSpringCacheManager createRedissonCacheManager(RedissonClient redissonClient) {
        return createRedissonCacheManager(redissonClient, (op, cache, ex) -> {
        });
    }

    static RedissonSpringCacheManager createRedissonCacheManager(
            RedissonClient redissonClient, DegradedObserver degradedObserver) {
        Map<String, CacheConfig> configs = new LinkedHashMap<>();
        configs.put(MarketCacheNames.CATEGORIES, boundedCacheConfig(Duration.ofMinutes(10), CATEGORIES_MAX_SIZE));
        configs.put(MarketCacheNames.SHOP, boundedCacheConfig(Duration.ofMinutes(3), SHOP_MAX_SIZE));
        configs.put(MarketCacheNames.CATALOG_DETAIL,
                boundedCacheConfig(Duration.ofSeconds(30), CATALOG_DETAIL_MAX_SIZE));
        configs.put(MarketCacheNames.CATALOG_LIST, boundedCacheConfig(Duration.ofSeconds(30), CATALOG_LIST_MAX_SIZE));
        var manager = new RedissonSpringCacheManager(redissonClient, configs) {
            @Override
            public Cache getCache(String name) {
                try {
                    return super.getCache(name);
                } catch (RuntimeException ex) {
                    degradedObserver.onDegraded("resolve", name, ex);
                    return new NoOpCache(name);
                }
            }
        };
        // 4 个公开目录查询方法均不返回 null（不存在抛 NOT_FOUND 异常），禁用空值缓存避免语义误导。
        manager.setAllowNullValues(false);
        return manager;
    }

    @Bean
    @ConditionalOnBean(RedissonClient.class)
    @ConditionalOnMissingBean(WechatAccessTokenManager.TokenStore.class)
    WechatAccessTokenManager.TokenStore redissonWechatTokenStore(
            RedissonClient redissonClient, ObjectProvider<Clock> clockProvider) {
        return createRedissonWechatTokenStore(
                redissonClient, clockProvider.getIfAvailable(Clock::systemUTC), this::recordDegraded);
    }

    public static WechatAccessTokenManager.TokenStore createRedissonWechatTokenStore(
            RedissonClient redissonClient, Clock clock) {
        return createRedissonWechatTokenStore(redissonClient, clock, (op, cache, ex) -> {
        });
    }

    public static WechatAccessTokenManager.TokenStore createRedissonWechatTokenStore(
            RedissonClient redissonClient, Clock clock, DegradedObserver degradedObserver) {
        return new RedissonWechatTokenStore(redissonClient, clock, degradedObserver);
    }

    @FunctionalInterface
    public interface DegradedObserver {
        void onDegraded(String operation, String cacheName, RuntimeException ex);
    }

    /**
     * 基于 Redisson {@link RBucket}（{@link StringCodec}）的微信 {@code access_token} 分布式共享缓存。
     * 任何 Redis 异常均触发 Fail-Open 降级至进程内快照，并仅上报操作名与逻辑缓存名，绝不记录明文 token 或键名。
     */
    static final class RedissonWechatTokenStore implements WechatAccessTokenManager.TokenStore {
        private final RedissonClient redissonClient;
        private final Clock clock;
        private final DegradedObserver degradedObserver;
        private final ConcurrentHashMap<String, WechatAccessTokenManager.CachedToken> localFallback = new ConcurrentHashMap<>();

        RedissonWechatTokenStore(
                RedissonClient redissonClient, Clock clock, DegradedObserver degradedObserver) {
            this.redissonClient = Objects.requireNonNull(redissonClient, "redissonClient");
            this.clock = Objects.requireNonNull(clock, "clock");
            this.degradedObserver = Objects.requireNonNull(degradedObserver, "degradedObserver");
        }

        @Override
        public Optional<WechatAccessTokenManager.CachedToken> get(String cacheKey) {
            if (cacheKey == null || cacheKey.isBlank()) {
                return Optional.empty();
            }
            try {
                RBucket<String> bucket = redissonClient.getBucket(cacheKey, StringCodec.INSTANCE);
                String raw = bucket.get();
                if (raw == null) {
                    localFallback.remove(cacheKey);
                    return Optional.empty();
                }
                Optional<WechatAccessTokenManager.CachedToken> decoded = decodeToken(raw);
                if (decoded.isEmpty() || !clock.instant().isBefore(decoded.get().expiresAt())) {
                    localFallback.remove(cacheKey);
                    evictQuietly(bucket);
                    return Optional.empty();
                }
                WechatAccessTokenManager.CachedToken token = decoded.get();
                localFallback.put(cacheKey, token);
                return Optional.of(token);
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("get", WECHAT_TOKEN_CACHE_NAME, ex);
                return readLocalFallback(cacheKey);
            }
        }

        @Override
        public void put(String cacheKey, WechatAccessTokenManager.CachedToken token) {
            if (cacheKey == null || cacheKey.isBlank() || token == null) {
                return;
            }
            Duration ttl = Duration.between(clock.instant(), token.expiresAt());
            if (ttl.isZero() || ttl.isNegative()) {
                localFallback.remove(cacheKey);
                evict(cacheKey);
                return;
            }
            localFallback.put(cacheKey, token);
            String payload = token.expiresAt().toEpochMilli() + "\n" + token.accessToken();
            try {
                redissonClient.getBucket(cacheKey, StringCodec.INSTANCE).set(payload, ttl);
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("put", WECHAT_TOKEN_CACHE_NAME, ex);
            }
        }

        @Override
        public void evict(String cacheKey) {
            if (cacheKey == null || cacheKey.isBlank()) {
                return;
            }
            localFallback.remove(cacheKey);
            try {
                redissonClient.getBucket(cacheKey, StringCodec.INSTANCE).delete();
            } catch (RuntimeException ex) {
                degradedObserver.onDegraded("evict", WECHAT_TOKEN_CACHE_NAME, ex);
            }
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
        DiagnosticLogPort log = logProvider.getIfAvailable(() -> DiagnosticLogPort.NOOP);
        log.warn("cache.redisson.degraded", Map.of("operation", operation, "cache", safeCache), ex);
    }

    private static CacheConfig boundedCacheConfig(Duration ttl, int maxSize) {
        var config = new CacheConfig(ttl.toMillis(), 0);
        config.setMaxSize(maxSize);
        config.setEvictionMode(EvictionMode.LRU);
        return config;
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
