package com.yifulu.market.infrastructure.cloud;

import com.yifulu.market.domain.shared.adapter.port.DistributedRateLimiterPort;
import com.yifulu.market.infrastructure.cloud.MinimalRespClient.EndpointConfig;
import com.yifulu.market.infrastructure.cloud.MinimalRespClient.RespException;
import com.yifulu.market.infrastructure.cloud.MinimalRespClient.RespSession;
import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

/**
 * 基于 Redis/Tair 原生 TCP RESP2 协议的原子固定窗口分布式限流器。
 *
 * <p>优先通过单次原子 {@code EVAL} Lua 脚本完成 {@code INCR + PEXPIRE + PTTL}；
 * 若兼容代理不支持 {@code EVAL}，则在同一连接会话内自动回退至 {@code INCR + PEXPIRE + PTTL}。
 * 对后端故障显式区分 {@link FailureMode#FAIL_CLOSED}（登录、短信、支付等安全关键接口默认）与
 * {@link FailureMode#FAIL_OPEN}（只读浏览接口可选降级放行）。
 */
public final class FixedWindowRedisRateLimiter implements DistributedRateLimiterPort {

    /**
     * Redis/Tair 不可达或发生通信/鉴权异常时的显式降级策略。
     */
    public enum FailureMode {
        /** 失败即拒绝：适用于登录、短信验证码、支付/退款等安全关键入口。 */
        FAIL_CLOSED,
        /** 失败即放行：仅适用于非关键只读浏览入口，防止缓存故障引发大面积不可用。 */
        FAIL_OPEN
    }

    /** 原子固定窗口计数与 TTL 兜底 Lua 脚本（兼容 Redis 6+/7+ 与阿里云 Tair）。 */
    static final String ATOMIC_FIXED_WINDOW_LUA = "local current = redis.call('INCR', KEYS[1]) "
            + "if current == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end "
            + "local ttl = redis.call('PTTL', KEYS[1]) "
            + "if ttl < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) ttl = tonumber(ARGV[1]) end "
            + "return {current, ttl}";

    /** 默认限流键命名空间前缀。 */
    public static final String DEFAULT_KEY_PREFIX = "yifulu:rl";

    /** 默认连接超时（1 秒）。 */
    public static final Duration DEFAULT_CONNECT_TIMEOUT = Duration.ofSeconds(1);

    /** 默认读取超时（1 秒）。 */
    public static final Duration DEFAULT_READ_TIMEOUT = Duration.ofSeconds(1);

    /** 不可变分布式限流配置（默认 {@link FailureMode#FAIL_CLOSED}，{@link #toString()} 脱敏密码）。 */
    public record Config(
            String host,
            int port,
            String password,
            int database,
            Duration connectTimeout,
            Duration readTimeout,
            String keyPrefix,
            FailureMode failureMode) {

        public Config {
            Objects.requireNonNull(failureMode, "failureMode");
            keyPrefix = normalizeKeyPrefix(keyPrefix);
            // 复用 EndpointConfig 完成 host/port/db/timeout 强校验
            new EndpointConfig(host, port, password, database, connectTimeout, readTimeout);
        }

        public EndpointConfig toEndpointConfig() {
            return new EndpointConfig(host, port, password, database, connectTimeout, readTimeout);
        }

        public static Builder builder() {
            return new Builder();
        }

        @Override
        public String toString() {
            return "Config{"
                    + "host='" + host + '\''
                    + ", port=" + port
                    + ", password='***'"
                    + ", database=" + database
                    + ", connectTimeout=" + connectTimeout
                    + ", readTimeout=" + readTimeout
                    + ", keyPrefix='" + keyPrefix + '\''
                    + ", failureMode=" + failureMode
                    + '}';
        }

        private static String normalizeKeyPrefix(String rawPrefix) {
            if (rawPrefix == null || rawPrefix.isBlank()) {
                return DEFAULT_KEY_PREFIX;
            }
            String trimmed = rawPrefix.strip();
            for (int i = 0; i < trimmed.length(); i++) {
                char ch = trimmed.charAt(i);
                if (Character.isISOControl(ch) || Character.isWhitespace(ch)) {
                    throw new IllegalArgumentException("keyPrefix 包含非法空白或控制字符");
                }
            }
            return trimmed;
        }

        /** {@link Config} 流式构建器（默认 {@link FailureMode#FAIL_CLOSED}）。 */
        public static final class Builder {
            private String host = "127.0.0.1";
            private int port = 6379;
            private String password;
            private int database;
            private Duration connectTimeout = DEFAULT_CONNECT_TIMEOUT;
            private Duration readTimeout = DEFAULT_READ_TIMEOUT;
            private String keyPrefix = DEFAULT_KEY_PREFIX;
            private FailureMode failureMode = FailureMode.FAIL_CLOSED;

            private Builder() {
            }

            public Builder host(String host) {
                this.host = host;
                return this;
            }

            public Builder port(int port) {
                this.port = port;
                return this;
            }

            public Builder password(String password) {
                this.password = password;
                return this;
            }

            public Builder database(int database) {
                this.database = database;
                return this;
            }

            public Builder connectTimeout(Duration connectTimeout) {
                this.connectTimeout = connectTimeout;
                return this;
            }

            public Builder readTimeout(Duration readTimeout) {
                this.readTimeout = readTimeout;
                return this;
            }

            public Builder keyPrefix(String keyPrefix) {
                this.keyPrefix = keyPrefix;
                return this;
            }

            public Builder failureMode(FailureMode failureMode) {
                this.failureMode = failureMode;
                return this;
            }

            public Config build() {
                return new Config(
                        host, port, password, database, connectTimeout, readTimeout, keyPrefix, failureMode);
            }
        }
    }

    private final Config config;
    private final MinimalRespClient respClient;

    public FixedWindowRedisRateLimiter(Config config) {
        this.config = Objects.requireNonNull(config, "config");
        this.respClient = new MinimalRespClient(config.toEndpointConfig());
    }

    public Config config() {
        return config;
    }

    @Override
    public RateLimitDecision tryAcquire(String bucketKey, int maxPermits, Duration window, Instant now) {
        String normalizedKey = DistributedRateLimiterPort.validateAcquireArguments(bucketKey, maxPermits, window, now);
        long windowMillis = window.toMillis();
        long windowSlot = Math.floorDiv(now.toEpochMilli(), windowMillis);
        long remainingWindowMs = Math.max(1L, windowMillis - Math.floorMod(now.toEpochMilli(), windowMillis));
        String redisKey = config.keyPrefix() + ":" + normalizedKey + ":" + windowSlot;

        try {
            WindowCounter counter = respClient.withSession(
                    session -> incrementWindow(session, redisKey, remainingWindowMs));
            if (counter.current() <= maxPermits) {
                int remaining = (int) Math.max(0L, maxPermits - counter.current());
                return RateLimitDecision.allowed(remaining);
            }
            long retryAfter = counter.ttlMillis() > 0L ? counter.ttlMillis() : remainingWindowMs;
            return RateLimitDecision.rejected(retryAfter);
        } catch (RuntimeException e) {
            return applyFailureMode(maxPermits, remainingWindowMs);
        }
    }

    @Override
    public boolean healthy() {
        return respClient.ping();
    }

    private WindowCounter incrementWindow(RespSession session, String redisKey, long ttlMillis) throws IOException {
        try {
            Object raw = session.send(
                    "EVAL",
                    ATOMIC_FIXED_WINDOW_LUA,
                    "1",
                    redisKey,
                    Long.toString(ttlMillis));
            return parseEvalReply(raw, ttlMillis);
        } catch (RespException e) {
            if (!isUnknownEvalCommand(e)) {
                throw e;
            }
            return incrementWithBasicCommands(session, redisKey, ttlMillis);
        }
    }

    private static WindowCounter incrementWithBasicCommands(
            RespSession session,
            String redisKey,
            long ttlMillis) throws IOException {
        long current = toLong(session.send("INCR", redisKey));
        if (current == 1L) {
            session.send("PEXPIRE", redisKey, Long.toString(ttlMillis));
            return new WindowCounter(current, ttlMillis);
        }
        long pttl = toLong(session.send("PTTL", redisKey));
        if (pttl < 0L) {
            session.send("PEXPIRE", redisKey, Long.toString(ttlMillis));
            pttl = ttlMillis;
        }
        return new WindowCounter(current, pttl);
    }

    private static WindowCounter parseEvalReply(Object raw, long fallbackTtlMillis) {
        if (raw instanceof List<?> list && list.size() >= 2) {
            long count = toLong(list.get(0));
            long ttl = toLong(list.get(1));
            return new WindowCounter(count, ttl > 0L ? ttl : fallbackTtlMillis);
        }
        throw new RespException("Redis EVAL 返回了非预期响应格式", false);
    }

    private static boolean isUnknownEvalCommand(RespException e) {
        if (!e.isServerError() || e.getMessage() == null) {
            return false;
        }
        String lower = e.getMessage().toLowerCase(Locale.ROOT);
        return lower.contains("unknown command") && lower.contains("eval");
    }

    private static long toLong(Object value) {
        if (value instanceof Number n) {
            return n.longValue();
        }
        if (value instanceof String s) {
            return Long.parseLong(s);
        }
        throw new RespException("Redis 返回值无法解析为整数", false);
    }

    private RateLimitDecision applyFailureMode(int maxPermits, long retryAfterMillis) {
        return switch (config.failureMode()) {
            case FAIL_CLOSED -> RateLimitDecision.rejected(retryAfterMillis);
            case FAIL_OPEN -> RateLimitDecision.allowed(Math.max(0, maxPermits - 1));
        };
    }

    private record WindowCounter(long current, long ttlMillis) {}
}
