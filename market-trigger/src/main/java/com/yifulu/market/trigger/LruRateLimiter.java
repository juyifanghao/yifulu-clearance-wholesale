package com.yifulu.market.trigger;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.yifulu.market.types.BusinessException;
import com.yifulu.market.types.CommonErrorCode;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import io.github.bucket4j.TimeMeter;
import io.github.bucket4j.local.LocalBucket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 有界限流器（Caffeine + Bucket4j 无锁贪婪补充令牌桶）：默认上限 10,000 键且单键长度强制收敛 <= 160 字符，
 * 消除固定分钟窗边界双倍突发与单把全局锁争用；配置 {@link RateLimitBackend} 后优先走分布式后端并在后端异常时 Fail-Open 回退至本地桶。
 */
public final class LruRateLimiter {
    public static final int DEFAULT_MAX_ENTRIES = 10_000;
    public static final int MAX_KEY_LENGTH = 160;

    private static final Duration REFILL_PERIOD = Duration.ofMinutes(1);
    private static final long SAFE_EPOCH_SECONDS_BOUND = 9_223_372_035L;

    /**
     * 分布式限流后端 SPI（纯 JDK）：返回 {@code false} 或抛出 {@link BusinessException} 表示命中限流，
     * 抛出其他 {@link RuntimeException} 时由调用方 Fail-Open 回退至单机内存桶。
     */
    public interface RateLimitBackend {
        boolean tryAcquireMinuteWindow(
                String bucketNamespace, String boundedKey, long epochMinute, int maxPerMinute);

        SlidingFailureBucket.Permit tryReserveFailureSlot(
                String bucketNamespace, String boundedKey, long nowMs, long windowMs, int maxFailures);
    }

    private record BucketEntry(int maxPerMinute, LocalBucket bucket) {}

    private final Clock clock;
    private final String namespace;
    private final RateLimitBackend backend;
    private final TimeMeter timeMeter;
    private final Cache<String, BucketEntry> buckets;

    public LruRateLimiter(Clock clock) {
        this(clock, DEFAULT_MAX_ENTRIES, null, null);
    }

    public LruRateLimiter(Clock clock, int maxEntries) {
        this(clock, maxEntries, null, null);
    }

    public LruRateLimiter(Clock clock, int maxEntries, String namespace, RateLimitBackend backend) {
        this.clock = Objects.requireNonNull(clock, "clock");
        if (maxEntries < 1) {
            throw new IllegalArgumentException("maxEntries must be >= 1");
        }
        if (backend != null && (namespace == null || namespace.isBlank())) {
            throw new IllegalArgumentException("namespace must not be blank when backend is configured");
        }
        this.namespace = namespace;
        this.backend = backend;
        this.timeMeter = clockTimeMeter(clock);
        this.buckets = Caffeine.newBuilder()
                .initialCapacity(Math.min(128, maxEntries))
                .maximumSize(maxEntries)
                .expireAfterAccess(REFILL_PERIOD)
                .ticker(() -> clockNanos(clock))
                .executor(Runnable::run)
                .build();
    }

    public void acquire(String rawKey, int maxPerMinute) {
        String key = boundedKey(rawKey);
        if (backend != null) {
            long minute = clock.instant().getEpochSecond() / 60L;
            try {
                boolean allowed = backend.tryAcquireMinuteWindow(namespace, key, minute, maxPerMinute);
                if (!allowed) {
                    throw new BusinessException(CommonErrorCode.RATE_LIMITED);
                }
                return;
            } catch (BusinessException limited) {
                throw limited;
            } catch (RuntimeException unavailable) {
                // Fail-Open: 分布式后端异常时无缝回退至进程内有界令牌桶
            }
        }
        acquireLocal(key, maxPerMinute);
    }

    private void acquireLocal(String key, int maxPerMinute) {
        if (maxPerMinute <= 0) {
            throw new BusinessException(CommonErrorCode.RATE_LIMITED);
        }
        BucketEntry entry = buckets.get(key, ignored -> new BucketEntry(maxPerMinute, createBucket(maxPerMinute)));
        if (entry.maxPerMinute() != maxPerMinute) {
            entry = buckets.asMap().compute(
                    key,
                    (ignored, current) -> (current != null && current.maxPerMinute() == maxPerMinute)
                            ? current
                            : new BucketEntry(maxPerMinute, createBucket(maxPerMinute)));
        }
        if (!entry.bucket().tryConsume(1)) {
            throw new BusinessException(CommonErrorCode.RATE_LIMITED);
        }
    }

    private LocalBucket createBucket(int maxPerMinute) {
        Bandwidth limit = Bandwidth.builder()
                .capacity(maxPerMinute)
                .refillGreedy(maxPerMinute, REFILL_PERIOD)
                .build();
        return Bucket.builder()
                .withCustomTimePrecision(timeMeter)
                .addLimit(limit)
                .build();
    }

    public int maxStoredKeyLengthForTest() {
        int max = 0;
        for (String k : buckets.asMap().keySet()) {
            if (k.length() > max) {
                max = k.length();
            }
        }
        return max;
    }

    long estimatedSizeForTest() {
        buckets.cleanUp();
        return buckets.estimatedSize();
    }

    static String boundedKey(String rawKey) {
        if (rawKey == null || rawKey.isBlank()) {
            return "unknown";
        }
        if (rawKey.length() <= MAX_KEY_LENGTH) {
            return rawKey;
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(rawKey.getBytes(StandardCharsets.UTF_8));
            return rawKey.substring(0, 64) + "#sha256:" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private static TimeMeter clockTimeMeter(Clock clock) {
        return new TimeMeter() {
            @Override
            public long currentTimeNanos() {
                return clockNanos(clock);
            }

            @Override
            public boolean isWallClockBased() {
                return true;
            }
        };
    }

    private static long clockNanos(Clock clock) {
        Instant now = clock.instant();
        long seconds = now.getEpochSecond();
        if (seconds >= -SAFE_EPOCH_SECONDS_BOUND && seconds <= SAFE_EPOCH_SECONDS_BOUND) {
            return seconds * 1_000_000_000L + now.getNano();
        }
        return TimeUnit.MILLISECONDS.toNanos(now.toEpochMilli());
    }

    /**
     * 滑动窗口失败次数限流桶（Caffeine 有界缓存 + 按键粒度原子预占槽位，仅在成功或非目标错误时释放本次预占槽位，绝不清空历史失败记录）。
     */
    public static final class SlidingFailureBucket {
        private final Clock clock;
        private final long windowMs;
        private final String namespace;
        private final RateLimitBackend backend;
        private final Cache<String, List<AttemptSlot>> buckets;

        private static final class AttemptSlot {
            final long timestampMs;

            AttemptSlot(long timestampMs) {
                this.timestampMs = timestampMs;
            }
        }

        public interface Permit {
            void release();
        }

        public SlidingFailureBucket(Clock clock, long windowMs) {
            this(clock, windowMs, DEFAULT_MAX_ENTRIES, null, null);
        }

        public SlidingFailureBucket(Clock clock, long windowMs, int maxEntries) {
            this(clock, windowMs, maxEntries, null, null);
        }

        public SlidingFailureBucket(
                Clock clock, long windowMs, int maxEntries, String namespace, RateLimitBackend backend) {
            this.clock = Objects.requireNonNull(clock, "clock");
            if (windowMs < 1L || maxEntries < 1) {
                throw new IllegalArgumentException("Invalid sliding bucket parameters");
            }
            if (backend != null && (namespace == null || namespace.isBlank())) {
                throw new IllegalArgumentException("namespace must not be blank when backend is configured");
            }
            this.windowMs = windowMs;
            this.namespace = namespace;
            this.backend = backend;
            this.buckets = Caffeine.newBuilder()
                    .initialCapacity(Math.min(128, maxEntries))
                    .maximumSize(maxEntries)
                    .expireAfterAccess(Duration.ofMillis(windowMs))
                    .ticker(() -> TimeUnit.MILLISECONDS.toNanos(clock.instant().toEpochMilli()))
                    .executor(Runnable::run)
                    .build();
        }

        public Permit reserve(String rawKey, int maxFailures) {
            String key = boundedKey(rawKey);
            long nowMs = clock.instant().toEpochMilli();
            if (backend != null) {
                try {
                    Permit permit = backend.tryReserveFailureSlot(namespace, key, nowMs, windowMs, maxFailures);
                    if (permit != null) {
                        return permit;
                    }
                } catch (BusinessException limited) {
                    throw limited;
                } catch (RuntimeException unavailable) {
                    // Fail-Open: 分布式后端异常时无缝回退至进程内滑动失败窗口
                }
            }
            return reserveLocal(key, nowMs, maxFailures);
        }

        private Permit reserveLocal(String key, long nowMs, int maxFailures) {
            if (maxFailures <= 0) {
                throw new BusinessException(CommonErrorCode.RATE_LIMITED);
            }
            var slot = new AttemptSlot(nowMs);
            boolean[] rejected = {false};
            buckets.asMap().compute(key, (ignored, existing) -> {
                List<AttemptSlot> list = existing;
                if (list != null) {
                    list.removeIf(s -> nowMs - s.timestampMs >= windowMs);
                    if (list.size() >= maxFailures) {
                        rejected[0] = true;
                        return list.isEmpty() ? null : list;
                    }
                } else {
                    list = new ArrayList<>(Math.min(maxFailures, 8));
                }
                list.add(slot);
                return list;
            });
            if (rejected[0]) {
                throw new BusinessException(CommonErrorCode.RATE_LIMITED);
            }
            var released = new AtomicBoolean(false);
            return () -> {
                if (released.compareAndSet(false, true)) {
                    releaseSlot(key, slot);
                }
            };
        }

        private void releaseSlot(String key, AttemptSlot slot) {
            long nowMs = clock.instant().toEpochMilli();
            buckets.asMap().computeIfPresent(key, (ignored, list) -> {
                list.remove(slot);
                list.removeIf(s -> nowMs - s.timestampMs >= windowMs);
                return list.isEmpty() ? null : list;
            });
        }

        long estimatedSizeForTest() {
            buckets.cleanUp();
            return buckets.estimatedSize();
        }
    }
}
